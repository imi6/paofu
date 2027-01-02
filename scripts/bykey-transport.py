#!/usr/bin/env python3
"""Read-only Liangxu transport. Credentials arrive on stdin and are never printed."""
import json
import re
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from decimal import Decimal, InvalidOperation
from urllib.parse import quote

ROOT = "https://agy.bykey.ai"
MAX_RESPONSE = 4 * 1024 * 1024
MAX_PAGES = 50
MAX_BILLS = 5000
MAX_USAGE_PAGES = 40
MAX_USAGE_PEOPLE = 1000
MAX_USAGE_PAGE_ROWS = 100
MAX_USAGE_DAYS = 31
MAX_USAGE_WORKERS = 8
FORBIDDEN_HEADERS = {
    "host", "cookie", "content-length", "connection", "accept-encoding",
    "content-type", "user-agent", "origin", "referer",
}


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
    sys.stdout.flush()


def fail(code, status=None):
    payload = {"ok": False, "code": code}
    if isinstance(status, int) and not isinstance(status, bool) and 100 <= status <= 599:
        payload["status"] = status
    emit(payload)
    raise SystemExit(0)


def text(value, limit):
    return isinstance(value, str) and 0 < len(value) <= limit and not re.search(r"[\r\n\x00-\x1f\x7f]", value)


def safe_text(value, limit, allow_empty=False):
    return isinstance(value, str) and (allow_empty or 0 < len(value) <= limit) and len(value) <= limit and not re.search(r"[\r\n\x00-\x1f\x7f]", value)


def read_usage_request(data):
    product = data.get("product", "antigravity")
    from_date = data.get("from")
    to_date = data.get("to")
    if not isinstance(product, str) or not re.match(r"^[A-Za-z0-9_-]{1,40}$", product):
        fail("invalid")
    if not isinstance(from_date, str) or not isinstance(to_date, str):
        fail("invalid")
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", from_date) or not re.match(r"^\d{4}-\d{2}-\d{2}$", to_date):
        fail("invalid")
    try:
        start = date.fromisoformat(from_date)
        end = date.fromisoformat(to_date)
    except Exception:
        fail("invalid")
    if end < start or (end - start).days + 1 > MAX_USAGE_DAYS:
        fail("invalid")
    return product, from_date, to_date


def usage_count(value):
    return not isinstance(value, bool) and isinstance(value, int) and 0 <= value <= 10 ** 15


def usage_amount(value):
    return isinstance(value, str) and 0 < len(value) <= 64 and bool(re.match(r"^-?\d+(?:\.\d+)?$", value))


def usage_totals(value):
    if value is None:
        return None
    if not isinstance(value, dict):
        fail("invalid")
    counts = {}
    for key in ("accounts", "requests", "tokens"):
        if not usage_count(value.get(key)):
            fail("invalid")
        counts[key] = value[key]
    for key in ("usd", "cny"):
        if not usage_amount(value.get(key)):
            fail("invalid")
        counts[key] = value[key]
    return counts


def usage_customer_id(value):
    if value is None:
        return ""
    if not isinstance(value, str) or len(value) > 64 or not re.match(r"^[A-Za-z0-9_-]+$", value):
        return ""
    return value


def usage_person(value):
    if not isinstance(value, dict):
        fail("invalid")
    username = value.get("username")
    name = value.get("name")
    if username is None:
        username = ""
    if name is None:
        name = ""
    if not safe_text(username, 128, allow_empty=True) or not safe_text(name, 128, allow_empty=True):
        fail("invalid")
    display = username or name
    if not re.match(r"^[A-Za-z0-9_.@-]{1,128}$", display):
        fail("invalid")
    team = value.get("team")
    if team is None:
        team = ""
    if not safe_text(team, 128, allow_empty=True):
        fail("invalid")
    role = value.get("uiRole")
    if role is None:
        role = ""
    if not isinstance(role, str) or not re.match(r"^[A-Za-z0-9_-]{0,32}$", role):
        fail("invalid")
    has_data = value.get("hasData")
    if not isinstance(has_data, bool):
        fail("invalid")
    for key in ("accounts", "requests", "tokens"):
        if not usage_count(value.get(key)):
            fail("invalid")
    for key in ("usd", "cny"):
        if not usage_amount(value.get(key)):
            fail("invalid")
    return {
        "username": display,
        "name": name,
        "team": team,
        "uiRole": role,
        "accounts": value["accounts"],
        "requests": value["requests"],
        "tokens": value["tokens"],
        "usd": value["usd"],
        "cny": value["cny"],
        "hasData": has_data,
    }, usage_customer_id(value.get("customerId"))


def sum_usage_total(people, template):
    """Recomputes the aggregate row from refreshed per-person rows."""
    if template is None:
        return None
    accounts = 0
    requests = 0
    tokens = 0
    usd = Decimal(0)
    cny = Decimal(0)
    try:
        for person in people:
            accounts += person["accounts"]
            requests += person["requests"]
            tokens += person["tokens"]
            usd += Decimal(person["usd"])
            cny += Decimal(person["cny"])
    except (InvalidOperation, KeyError):
        fail("invalid")
    return {
        "accounts": accounts,
        "requests": requests,
        "tokens": tokens,
        "usd": format(usd, "f"),
        "cny": format(cny, "f"),
    }


def read_member_request(data, mode):
    if mode == "list_members":
        query = data.get("query", "")
        if query is None:
            query = ""
        if not isinstance(query, str) or len(query) > 64 or not re.match(r"^[A-Za-z0-9_.@-]*$", query):
            fail("invalid")
        limit = data.get("limit", 50)
        if isinstance(limit, bool) or not isinstance(limit, int) or not (1 <= limit <= 100):
            fail("invalid")
        return {"query": query, "limit": limit}
    name = data.get("memberName")
    member_username = data.get("memberUsername")
    member_password = data.get("memberPassword")
    if not safe_text(name, 100) or not name.strip():
        fail("invalid")
    if not isinstance(member_username, str) or not re.match(r"^[A-Za-z0-9_.@-]{2,64}$", member_username):
        fail("invalid")
    if (not isinstance(member_password, str) or len(member_password) < 15 or len(member_password) > 128
            or len(member_password.strip()) < 15 or re.search(r"[\x00-\x1f\x7f]", member_password)
            or member_password.lower() == member_username.lower()):
        fail("invalid")
    return {"name": name.strip(), "username": member_username, "password": member_password}


def read_input():
    try:
        raw = sys.stdin.buffer.read(64 * 1024)
        data = json.loads(raw.decode("utf-8"))
    except Exception:
        fail("invalid")
    if not isinstance(data, dict) or not text(data.get("username"), 128) or not isinstance(data.get("password"), str):
        fail("invalid")
    password = data["password"]
    if not password or len(password) > 256 or re.search(r"[\x00-\x1f\x7f]", password):
        fail("invalid")
    proxy = data.get("proxy")
    if proxy is None:
        proxy = ""
    if not isinstance(proxy, str) or len(proxy) > 1000 or re.search(r"[\r\n\x00-\x1f\x7f]", proxy):
        fail("invalid")
    if proxy and not re.match(r"^(?:http|socks5)://", proxy):
        fail("invalid")
    # Clearance is optional: the transport always tries a direct request first and only
    # receives a Cloudflare clearance when a previous attempt hit a challenge.
    user_agent = data.get("userAgent")
    if user_agent is None or user_agent == "":
        user_agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36"
    elif not text(user_agent, 512):
        fail("invalid")
    cookies = data.get("cookies")
    if cookies is None:
        cookies = {}
    if not isinstance(cookies, dict) or len(cookies) > 100:
        fail("invalid")
    safe_cookies = {}
    for name, value in cookies.items():
        if not isinstance(name, str) or not isinstance(value, str) or len(name) > 128 or len(value) > 4096:
            fail("invalid")
        if not re.match(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$", name) or re.search(r"[\r\n\x00-\x1f\x7f]", value):
            fail("invalid")
        safe_cookies[name] = value
    headers = data.get("requestHeaders") or {}
    if not isinstance(headers, dict) or len(headers) > 80:
        fail("invalid")
    safe_headers = {}
    for name, value in headers.items():
        # Optional replay headers: skip malformed entries instead of failing the whole request.
        if not isinstance(name, str) or not isinstance(value, str) or len(name) > 128 or len(value) > 1024:
            continue
        if name.lower() in FORBIDDEN_HEADERS:
            continue
        if not re.match(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$", name) or re.search(r"[\r\n\x00-\x1f\x7f]", value):
            continue
        safe_headers[name] = value
    mode = data.get("mode", "bills")
    if mode not in ("bills", "usage", "list_members", "create_member"):
        fail("invalid")
    if mode == "usage":
        extra = read_usage_request(data)
    elif mode in ("list_members", "create_member"):
        extra = read_member_request(data, mode)
    else:
        extra = None
    return mode, extra, data["username"], password, proxy, user_agent, safe_cookies, safe_headers


def chrome_profile(user_agent):
    """Pick the closest curl_cffi Chrome TLS profile to the clearance User-Agent."""
    match = re.search(r"Chrome/(\d+)", user_agent or "")
    if not match:
        return "chrome"
    wanted = int(match.group(1))
    try:
        from curl_cffi.requests.impersonate import BrowserType
    except Exception:
        return "chrome"
    versions = {}
    try:
        names = [getattr(item, "name", "") for item in BrowserType]
    except Exception:
        return "chrome"
    for name in names:
        item = re.fullmatch(r"chrome(\d+)", name or "")
        if item:
            versions[int(item.group(1))] = name
    if not versions:
        return "chrome"
    ordered = sorted(versions)
    lower = [version for version in ordered if version <= wanted]
    if lower:
        return versions[lower[-1]]
    return versions[ordered[0]]


def main():
    try:
        from curl_cffi import requests
    except Exception:
        fail("transport_missing")

    mode, extra, username, password, proxy, user_agent, cookies, extra_headers = read_input()
    # No proxy configured: pass nothing to curl_cffi and explicitly clear CURLOPT_PROXY /
    # CURLOPT_PROXYTYPE so libcurl does not silently pick up http_proxy/https_proxy/ALL_PROXY.
    proxies = {"http": proxy, "https": proxy} if proxy else None
    profile = chrome_profile(user_agent)

    def build_session(cookie_pairs=None):
        try:
            created = requests.Session(impersonate=profile)
        except Exception:
            created = requests.Session(impersonate="chrome")
        if not proxy:
            try:
                from curl_cffi import CurlOpt
                created.curl_options = {CurlOpt.PROXY: "", CurlOpt.PROXYTYPE: 0}
            except Exception:
                pass
        created.headers.update(extra_headers)
        created.headers["User-Agent"] = user_agent
        created.headers["Accept-Language"] = extra_headers.get("accept-language", "zh-CN,zh;q=0.9,en;q=0.8")
        for name, value in (cookie_pairs if cookie_pairs is not None else cookies.items()):
            created.cookies.set(name, value, domain=".bykey.ai", path="/")
        return created

    session = build_session()

    def request_error(error):
        code = getattr(error, "code", None)
        if isinstance(code, bool) or not isinstance(code, int):
            match = re.search(r"curl:\s*\((\d+)\)", str(error))
            code = int(match.group(1)) if match else None
        message = str(error).lower()
        if code == 28 or "timed out" in message or "timeout" in message:
            return "timeout"
        if "proxy" in message or (proxy and code in (5, 7)):
            return "proxy"
        return "network"

    def raw_request(active_session, method, path, **kwargs):
        """Returns (response, content_type, error_code); never exits the process."""
        try:
            response = active_session.request(
                method, ROOT + path, proxies=proxies, timeout=25, allow_redirects=False, verify=True, **kwargs
            )
        except Exception as error:
            return None, None, request_error(error)
        if len(response.content) > MAX_RESPONSE:
            return None, None, "invalid"
        content_type = (response.headers.get("content-type") or "").lower()
        if (response.headers.get("cf-mitigated") or "").lower() == "challenge" or (
            response.status_code in (401, 403, 429, 503) and "text/html" in content_type
        ):
            return None, None, "challenge"
        return response, content_type, None

    def request(method, path, **kwargs):
        response, content_type, error = raw_request(session, method, path, **kwargs)
        if error:
            fail(error)
        return response, content_type

    if cookies:
        # Visit the site once with the clearance so Cloudflare can issue any companion
        # cookies (for example __cf_bm) before calling the JSON API.
        request("GET", "/", headers={"Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"})

    def parse_json(response, content_type):
        """Returns (value, error_code); never exits the process."""
        if "application/json" not in content_type:
            if (response.headers.get("cf-mitigated") or "").lower() == "challenge":
                return None, "challenge"
            marker = response.content[:8192].lower()
            if any(part in marker for part in (
                b"just a moment", b"cf-chl", b"challenge-platform",
                b"enable javascript and cookies", b"checking your browser",
            )):
                return None, "challenge"
            return None, ("challenge" if response.status_code in (401, 403) else "invalid")
        try:
            # Keep original decimal tokens as strings for exact downstream summing.
            value = json.loads(response.content.decode("utf-8"), parse_float=str)
        except Exception:
            return None, "invalid"
        if not isinstance(value, dict):
            return None, "invalid"
        return value, None

    def read_json(response, content_type):
        value, error = parse_json(response, content_type)
        if error:
            fail(error)
        return value

    login, content_type = request(
        "POST", "/api/auth/login", json={"username": username, "password": password},
        headers={"Accept": "application/json", "Origin": ROOT, "Referer": ROOT + "/"},
    )
    login_body = None
    if "application/json" in content_type:
        try:
            parsed = json.loads(login.content.decode("utf-8"), parse_float=str)
            if isinstance(parsed, dict):
                login_body = parsed
        except Exception:
            login_body = None

    def captcha_required(body):
        if not isinstance(body, dict):
            return False
        if body.get("captchaRequired") is True:
            return True
        error_code = body.get("error")
        return isinstance(error_code, str) and error_code in ("captcha_required", "captcha_invalid")

    if login.status_code != 200:
        if captcha_required(login_body):
            fail("captcha_required", login.status_code)
        if login.status_code == 429:
            fail("rate_limit", login.status_code)
        if login.status_code in (400, 401, 403):
            fail("auth")
        fail("upstream", login.status_code)
    if login_body is None:
        fail("invalid")
    if not isinstance(login_body.get("user"), dict):
        fail("auth")
    if not session.cookies.get("hub_session"):
        fail("session")

    if mode == "list_members":
        query = extra["query"]
        path = f"/api/me/members?limit={extra['limit']}"
        if query:
            path += f"&q={quote(query)}"
        response, content_type = request("GET", path, headers={"Accept": "application/json"})
        if response.status_code in (401, 403):
            fail("challenge")
        if response.status_code == 429:
            fail("rate_limit", 429)
        if response.status_code != 200:
            fail("upstream", response.status_code)
        body = read_json(response, content_type)
        items = body.get("members")
        if not isinstance(items, list) or len(items) > 1000:
            fail("invalid")
        members = []
        for item in items:
            if not isinstance(item, dict):
                fail("invalid")
            member_username = item.get("username")
            if not isinstance(member_username, str) or not re.match(r"^[A-Za-z0-9_.@-]{1,128}$", member_username):
                fail("invalid")
            member_name = item.get("name")
            if member_name is None:
                member_name = ""
            if not safe_text(member_name, 128, allow_empty=True):
                fail("invalid")
            members.append({"username": member_username, "name": member_name})
        total = body.get("total")
        if isinstance(total, bool) or not isinstance(total, int) or not (0 <= total <= 1000000):
            fail("invalid")
        truncated = body.get("truncated")
        if not isinstance(truncated, bool):
            fail("invalid")
        emit({"ok": True, "mode": "list_members", "members": members, "total": total, "truncated": truncated})
        return

    if mode == "create_member":
        response, content_type = request(
            "POST", "/api/team/members",
            json={"name": extra["name"], "username": extra["username"], "password": extra["password"], "role": "user"},
            headers={"Accept": "application/json", "Origin": ROOT, "Referer": ROOT + "/"},
        )
        if response.status_code in (200, 201):
            if "application/json" not in content_type:
                fail("invalid")
            try:
                created = json.loads(response.content.decode("utf-8"))
            except Exception:
                fail("invalid")
            if not isinstance(created, dict):
                fail("invalid")
            emit({"ok": True, "mode": "create_member", "member": {"username": extra["username"]}})
            return
        if response.status_code == 409:
            fail("conflict", 409)
        if response.status_code == 403:
            fail("forbidden", 403)
        if response.status_code in (400, 422):
            fail("rejected", response.status_code)
        if response.status_code == 429:
            fail("rate_limit", 429)
        if response.status_code == 401:
            fail("session", 401)
        fail("upstream", response.status_code)

    if mode == "usage":
        product, from_date, to_date = extra
        people = []
        customer_ids = []
        seen = set()
        person_rows = None
        total = None
        uncertain_tokens = False
        page = 1
        while page <= MAX_USAGE_PAGES:
            path = (f"/api/me/usage?view=stations&product={quote(product)}"
                    f"&from={from_date}&to={to_date}&page={page}")
            response, content_type = request("GET", path, headers={"Accept": "application/json"})
            if response.status_code in (401, 403):
                fail("challenge")
            if response.status_code != 200:
                fail("upstream", response.status_code)
            body = read_json(response, content_type)
            if body.get("product") != product:
                fail("invalid")
            rows_declared = body.get("personRows")
            if isinstance(rows_declared, bool) or not isinstance(rows_declared, int) or not (0 <= rows_declared <= MAX_USAGE_PEOPLE):
                fail("invalid")
            if person_rows is None:
                person_rows = rows_declared
                uncertain = body.get("uncertainTokens")
                if not isinstance(uncertain, bool):
                    fail("invalid")
                uncertain_tokens = uncertain
                total = usage_totals(body.get("total"))
            elif rows_declared != person_rows:
                fail("invalid")
            page_people = body.get("people")
            if not isinstance(page_people, list) or len(page_people) > MAX_USAGE_PAGE_ROWS:
                fail("invalid")
            for item in page_people:
                person, customer_id = usage_person(item)
                if person["username"] in seen:
                    fail("invalid")
                seen.add(person["username"])
                people.append(person)
                customer_ids.append(customer_id)
            if len(people) > person_rows:
                fail("invalid")
            if len(people) == person_rows:
                break
            if not page_people:
                fail("invalid")
            page += 1
        if page > MAX_USAGE_PAGES or person_rows is None or len(people) != person_rows:
            fail("invalid")

        # The list endpoint can keep returning stale per-person amounts. Query each member
        # individually with customerId + mode=self (same as the upstream UI) and use that
        # row when available; keep the list row as fallback for members that reject it.
        # Requests run in parallel so large teams stay well under the server action timeout.
        refreshed = False
        thread_local = threading.local()

        def active_cookie_pairs():
            # Thread sessions must reuse the logged-in cookies (e.g. hub_session).
            try:
                pairs = list(session.cookies.get_dict().items())
                if pairs:
                    return pairs
            except Exception:
                pass
            try:
                return [(cookie.name, cookie.value) for cookie in session.cookies.jar]
            except Exception:
                return []

        def worker_session():
            active = getattr(thread_local, "session", None)
            if active is None:
                active = build_session(active_cookie_pairs())
                thread_local.session = active
            return active

        def fetch_member(task):
            index, customer_id = task
            path = (f"/api/me/usage?view=stations&product={quote(product)}"
                    f"&from={from_date}&to={to_date}"
                    f"&customerId={quote(customer_id)}&mode=self&page=1")
            response, content_type, error = raw_request(
                worker_session(), "GET", path, headers={"Accept": "application/json"}
            )
            if error:
                return index, customer_id, "error", error, None, None
            if response.status_code in (400, 404, 422):
                return index, customer_id, "fallback", None, None, None
            if response.status_code == 429:
                return index, customer_id, "error", "rate_limit", 429, None
            if response.status_code != 200:
                return index, customer_id, "error", "upstream", response.status_code, None
            body, parse_error = parse_json(response, content_type)
            if parse_error:
                return index, customer_id, "error", parse_error, None, None
            return index, customer_id, "ok", None, None, body

        tasks = [(index, customer_id) for index, customer_id in enumerate(customer_ids) if customer_id]
        if tasks:
            with ThreadPoolExecutor(max_workers=min(MAX_USAGE_WORKERS, len(tasks))) as pool:
                for index, customer_id, kind, code, status, body in pool.map(fetch_member, tasks):
                    if kind == "error":
                        if isinstance(status, int):
                            fail(code, status)
                        fail(code)
                    if kind == "fallback":
                        continue
                    if body.get("product") != product:
                        fail("invalid")
                    if body.get("personRows") != 1:
                        fail("invalid")
                    single_people = body.get("people")
                    if not isinstance(single_people, list) or len(single_people) != 1:
                        fail("invalid")
                    person, returned_id = usage_person(single_people[0])
                    if returned_id and returned_id != customer_id:
                        fail("invalid")
                    if person["username"] in seen and person["username"] != people[index]["username"]:
                        fail("invalid")
                    people[index] = person
                    refreshed = True

        if refreshed:
            total = sum_usage_total(people, total)

        emit({
            "ok": True, "mode": "usage",
            "usage": {
                "product": product, "from": from_date, "to": to_date,
                "total": total, "uncertainTokens": uncertain_tokens,
                "personRows": person_rows, "people": people,
            },
        })
        return

    products_response, content_type = request("GET", "/api/me/products", headers={"Accept": "application/json"})
    if products_response.status_code in (401, 403):
        fail("challenge")
    if products_response.status_code != 200:
        fail("upstream", products_response.status_code)
    products_body = read_json(products_response, content_type)
    product_items = products_body.get("items")
    if not isinstance(product_items, list) or len(product_items) > 20:
        fail("invalid")
    products = []
    for item in product_items:
        product = item.get("product") if isinstance(item, dict) else None
        if not isinstance(product, str) or not re.match(r"^[A-Za-z0-9_-]{1,40}$", product):
            fail("invalid")
        if product not in products:
            products.append(product)

    bills = {}
    for product in products:
        rows = []
        page = 1
        page_size = 100
        declared_total = None
        while page <= MAX_PAGES:
            path = f"/api/me/bills?page={page}&pageSize={page_size}&product={quote(product)}"
            response, content_type = request("GET", path, headers={"Accept": "application/json"})
            if response.status_code == 400 and page_size == 100 and page == 1:
                page_size = 20
                continue
            if response.status_code in (401, 403):
                fail("challenge")
            if response.status_code != 200:
                fail("upstream", response.status_code)
            body = read_json(response, content_type)
            items = body.get("items")
            if not isinstance(items, list) or any(not isinstance(row, dict) for row in items):
                fail("invalid")
            rows.extend(items)
            if len(rows) > MAX_BILLS:
                fail("invalid")
            total = body.get("total")
            if total is not None:
                if isinstance(total, bool) or not isinstance(total, int) or total < 0 or total > MAX_BILLS:
                    fail("invalid")
                declared_total = total
                if len(rows) > declared_total:
                    fail("invalid")
                if len(rows) == declared_total:
                    break
            declared_size = body.get("pageSize")
            if declared_size is not None:
                if isinstance(declared_size, bool) or not isinstance(declared_size, int) or declared_size <= 0 or declared_size > 1000:
                    fail("invalid")
                page_size = declared_size
            if not items:
                if declared_total is not None:
                    fail("invalid")
                break
            if declared_total is None and len(items) < page_size:
                break
            page += 1
        if page > MAX_PAGES:
            fail("invalid")
        if declared_total is not None and len(rows) != declared_total:
            fail("invalid")
        bills[product] = rows

    emit({"ok": True, "mode": "bills", "products": products, "bills": bills})


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception:
        fail("unavailable")
