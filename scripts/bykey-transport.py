#!/usr/bin/env python3
"""Read-only Liangxu transport. Credentials arrive on stdin and are never printed."""
import json
import re
import sys
from urllib.parse import quote

ROOT = "https://agy.bykey.ai"
MAX_RESPONSE = 4 * 1024 * 1024
MAX_PAGES = 50
MAX_BILLS = 5000
FORBIDDEN_HEADERS = {
    "host", "cookie", "content-length", "connection", "accept-encoding",
    "content-type", "user-agent", "origin", "referer",
}


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
    sys.stdout.flush()


def fail(code):
    emit({"ok": False, "code": code})
    raise SystemExit(0)


def text(value, limit):
    return isinstance(value, str) and 0 < len(value) <= limit and not re.search(r"[\r\n\x00-\x1f\x7f]", value)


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
    return data["username"], password, proxy, user_agent, safe_cookies, safe_headers


def main():
    try:
        from curl_cffi import requests
    except Exception:
        fail("transport_missing")

    username, password, proxy, user_agent, cookies, extra_headers = read_input()
    # No proxy configured: pass nothing to curl_cffi and explicitly clear CURLOPT_PROXY /
    # CURLOPT_PROXYTYPE so libcurl does not silently pick up http_proxy/https_proxy/ALL_PROXY.
    proxies = {"http": proxy, "https": proxy} if proxy else None
    session = requests.Session(impersonate="chrome")
    if not proxy:
        try:
            from curl_cffi import CurlOpt
            session.curl_options = {CurlOpt.PROXY: "", CurlOpt.PROXYTYPE: 0}
        except Exception:
            pass
    session.headers.update(extra_headers)
    session.headers["User-Agent"] = user_agent
    session.headers["Accept-Language"] = extra_headers.get("accept-language", "zh-CN,zh;q=0.9,en;q=0.8")
    for name, value in cookies.items():
        session.cookies.set(name, value, domain=".bykey.ai", path="/")

    def request(method, path, **kwargs):
        try:
            response = session.request(
                method, ROOT + path, proxies=proxies, timeout=25, allow_redirects=False, verify=True, **kwargs
            )
        except Exception:
            fail("unavailable")
        if len(response.content) > MAX_RESPONSE:
            fail("invalid")
        content_type = (response.headers.get("content-type") or "").lower()
        if (response.headers.get("cf-mitigated") or "").lower() == "challenge" or (
            response.status_code in (401, 403, 429, 503) and "text/html" in content_type
        ):
            fail("challenge")
        return response, content_type

    def read_json(response, content_type):
        if "application/json" not in content_type:
            if (response.headers.get("cf-mitigated") or "").lower() == "challenge":
                fail("challenge")
            marker = response.content[:8192].lower()
            if any(part in marker for part in (
                b"just a moment", b"cf-chl", b"challenge-platform",
                b"enable javascript and cookies", b"checking your browser",
            )):
                fail("challenge")
            fail("challenge" if response.status_code in (401, 403) else "invalid")
        try:
            # Keep original decimal tokens as strings for exact downstream summing.
            value = json.loads(response.content.decode("utf-8"), parse_float=str)
        except Exception:
            fail("invalid")
        if not isinstance(value, dict):
            fail("invalid")
        return value

    login, content_type = request(
        "POST", "/api/auth/login", json={"username": username, "password": password},
        headers={"Accept": "application/json", "Origin": ROOT, "Referer": ROOT + "/"},
    )
    if login.status_code in (400, 401, 403):
        fail("auth")
    if login.status_code != 200:
        fail("unavailable")
    login_body = read_json(login, content_type)
    if not isinstance(login_body.get("user"), dict):
        fail("auth")
    if not session.cookies.get("hub_session"):
        fail("unavailable")

    products_response, content_type = request("GET", "/api/me/products", headers={"Accept": "application/json"})
    if products_response.status_code in (401, 403):
        fail("challenge")
    if products_response.status_code != 200:
        fail("unavailable")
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
                fail("unavailable")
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

    emit({"ok": True, "products": products, "bills": bills})


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception:
        fail("unavailable")
