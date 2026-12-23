#!/usr/bin/env python3
"""Standalone Liangxu / YesCaptcha diagnostic for use inside the container.

Run:  python3 /app/scripts/bykey-check.py
Reads credentials interactively (never echoed, never printed). Output contains only
status codes, counts and field-shape diagnostics; no passwords, client keys, proxy
URLs, cookie values, clearance values or bill rows are printed.
"""
import getpass
import json
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote, urlparse

ROOT = "https://agy.bykey.ai"
TRANSPORT = Path(__file__).resolve().parent / "bykey-transport.py"
MAX_API_BYTES = 256 * 1024
POLL_SECONDS = 5
MAX_POLLS = 36
FORBIDDEN_HEADERS = {
    "host", "cookie", "content-length", "connection", "accept-encoding", "content-type",
    "user-agent",
}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def mask_type(value):
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "bool"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, str):
        return "string"
    if isinstance(value, dict):
        return "object"
    if isinstance(value, list):
        return "array"
    return type(value).__name__


def clean_text(value):
    if not isinstance(value, str) or not value:
        return False
    return not any(ord(ch) < 32 or ord(ch) == 127 for ch in value)


def ask_secret(prompt):
    try:
        return getpass.getpass(prompt)
    except Exception:
        return input(prompt)


def validate_proxy(raw):
    value = raw.strip()
    if not value:
        return ""
    if len(value) > 1000 or any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in value):
        raise ValueError("代理地址格式无效")
    try:
        parsed = urlparse(value)
        port = parsed.port
    except Exception:
        raise ValueError("代理地址格式无效")
    if parsed.scheme not in ("http", "socks5") or not parsed.hostname or not port:
        raise ValueError("代理必须是带端口的 http:// 或 socks5:// 地址")
    if parsed.scheme == "socks5" and (parsed.username or parsed.password):
        raise ValueError("socks5:// 不支持账号密码，请改用 http://")
    return value


def post_json(url, payload):
    data = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        url, data=data, method="POST",
        headers={"Accept": "application/json", "Content-Type": "application/json"},
    )
    try:
        with OPENER.open(request, timeout=20) as response:
            body = response.read(MAX_API_BYTES + 1)
            status = getattr(response, "status", None) or response.getcode()
            headers = response.headers
            return {
                "status": status,
                "content_type": headers.get("content-type", ""),
                "content_length": headers.get("content-length"),
                "body": body,
                "redirected": False,
            }
    except urllib.error.HTTPError as error:
        headers = error.headers
        return {
            "status": error.code,
            "content_type": headers.get("content-type", "") if headers else "",
            "content_length": headers.get("content-length") if headers else None,
            "body": b"",
            "redirected": 300 <= error.code < 400,
        }
    except Exception as error:
        return {"error": type(error).__name__}


def describe_response(label, response):
    if "error" in response:
        print(f"  {label}: 请求失败 ({response['error']})，对应应用报错 captcha_unavailable")
        return None
    content_type = response["content_type"].split(";", 1)[0].strip().lower()
    body = response["body"]
    print(
        f"  {label}: HTTP {response['status']}, content-type={response['content_type'] or '(空)'}, "
        f"响应字节={len(body)}"
    )
    if response["redirected"]:
        print("  -> 发生重定向；应用要求不重定向，会判定 captcha_invalidResponse")
        return None
    if response["status"] != 200:
        print("  -> 非 200；应用会判定 captcha_unavailable")
        return None
    if content_type != "application/json":
        print("  -> content-type 不是 application/json；应用会判定 captcha_invalidResponse")
        return None
    declared = response["content_length"]
    if declared is not None and (not declared.isdigit() or int(declared) > MAX_API_BYTES):
        print("  -> content-length 异常或超过 256KB；应用会判定 captcha_invalidResponse")
        return None
    if len(body) > MAX_API_BYTES:
        print("  -> 响应超过 256KB；应用会判定 captcha_invalidResponse")
        return None
    try:
        parsed = json.loads(body.decode("utf-8"))
    except Exception:
        print("  -> 响应不是合法 UTF-8 JSON；应用会判定 captcha_invalidResponse")
        return None
    if not isinstance(parsed, dict):
        print(f"  -> JSON 顶层不是对象（实际 {mask_type(parsed)}）；应用会判定 captcha_invalidResponse")
        return None
    keys = sorted(str(key) for key in parsed.keys())
    print(f"  -> 顶层字段: {', '.join(keys) if keys else '(无)'}")
    return parsed


def report_api_error(parsed):
    error_id = parsed.get("errorId")
    print(f"  errorId: {error_id!r} (类型 {mask_type(error_id)})")
    if not isinstance(error_id, (int, float)) or isinstance(error_id, bool):
        print("  -> errorId 不是数字；应用会判定 captcha_invalidResponse")
        return False
    if error_id != 0:
        code = parsed.get("errorCode")
        safe_code = code if isinstance(code, str) and len(code) <= 80 and code.replace("_", "").isalnum() else "(非标准错误码)"
        print(f"  errorCode: {safe_code}")
        return False
    return True


def inspect_solution(solution):
    issues = []
    if not isinstance(solution, dict):
        return [f"solution 不是对象（实际 {mask_type(solution)}）"], None, {}, {}
    print(f"  solution 字段: {', '.join(sorted(str(k) for k in solution.keys())) or '(无)'}")

    user_agent = solution.get("user_agent") if isinstance(solution.get("user_agent"), str) else solution.get("userAgent")
    if not isinstance(user_agent, str):
        issues.append(f"缺少字符串 user_agent（实际 {mask_type(user_agent)}）")
        user_agent = None
    else:
        print(f"  user_agent: 长度 {len(user_agent)}")
        if len(user_agent) < 10 or len(user_agent) > 512 or not clean_text(user_agent):
            issues.append("user_agent 长度或字符不符合要求")
            user_agent = None

    raw_cookies = solution.get("cookies")
    cookies = {}
    if not isinstance(raw_cookies, dict):
        issues.append(f"cookies 不是对象（实际 {mask_type(raw_cookies)}）")
    else:
        entries = list(raw_cookies.items())
        names = []
        for name, value in entries:
            if not isinstance(name, str) or len(name) > 128 or any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in name):
                issues.append("存在非法 cookie 名称")
                continue
            names.append(name)
            if name in ("__proto__", "prototype", "constructor"):
                issues.append("cookie 名称含保留字段")
                continue
            if not isinstance(value, str) or len(value) > 4096 or not clean_text(value):
                issues.append(f"cookie {name} 的值不是合法字符串或过长")
                continue
            cookies[name] = value
        print(f"  cookies: 对象, {len(entries)} 项, 名称: {', '.join(names) if names else '(无)'}")
        if "cf_clearance" not in raw_cookies:
            issues.append("cookies 缺少 cf_clearance")
        elif not isinstance(raw_cookies.get("cf_clearance"), str) or not raw_cookies.get("cf_clearance"):
            issues.append("cf_clearance 值为空或不是字符串")

    headers = {}
    raw_headers = solution.get("request_headers")
    if raw_headers is not None:
        if not isinstance(raw_headers, dict):
            issues.append(f"request_headers 不是对象（实际 {mask_type(raw_headers)}）")
        else:
            header_names = []
            skipped = []
            for name, value in raw_headers.items():
                if not isinstance(name, str) or not re.match(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,128}$", name):
                    skipped.append("(非法名称)")
                    continue
                if not isinstance(value, str):
                    skipped.append(f"{name}(值类型 {mask_type(value)})")
                    continue
                if name.lower() == "cookie":
                    # Merge companion Cloudflare cookies from the solver's Cookie header
                    # (for example __cf_bm) into the cookie jar; never forward the header raw.
                    if len(value) <= 16384 and clean_text(value):
                        for part in value.split(";"):
                            piece = part.strip()
                            separator = piece.find("=")
                            if separator <= 0:
                                continue
                            cookie_name = piece[:separator].strip()
                            cookie_value = piece[separator + 1:].strip()
                            if not re.match(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,128}$", cookie_name):
                                continue
                            if cookie_name in ("__proto__", "prototype", "constructor"):
                                continue
                            if not cookie_value or len(cookie_value) > 4096:
                                continue
                            if cookie_name in cookies or len(cookies) >= 100:
                                continue
                            cookies[cookie_name] = cookie_value
                    continue
                if len(value) > 1024:
                    skipped.append(f"{name}(值过长)")
                    continue
                if not clean_text(value):
                    skipped.append(f"{name}(含控制字符)")
                    continue
                if name.lower() in FORBIDDEN_HEADERS:
                    continue
                header_names.append(name)
                headers[name.lower()] = value
            summary = f"  request_headers: 对象, {len(raw_headers)} 项, 将保留 {len(header_names)} 项"
            if skipped:
                summary += f", 跳过异常项: {', '.join(skipped)}"
            print(summary)
    else:
        print("  request_headers: 未提供（允许）")

    return issues, user_agent, cookies, headers


def run_transport(payload):
    if not TRANSPORT.exists():
        return {"ok": False, "code": "script_missing"}
    try:
        proc = subprocess.run(
            [sys.executable, "-X", "utf8", str(TRANSPORT)],
            input=json.dumps(payload).encode("utf-8"),
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=120,
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "code": "timeout"}
    try:
        parsed = json.loads(proc.stdout.decode("utf-8"))
    except Exception:
        return {"ok": False, "code": "bad_output"}
    if not isinstance(parsed, dict):
        return {"ok": False, "code": "bad_output"}
    return parsed


TRANSPORT_HINTS = {
    "challenge": "量序返回 Cloudflare 验证页",
    "auth": "量序账号或密码不正确",
    "unavailable": "传输脚本内部异常或未知上游错误",
    "rate_limit": "量序登录请求过于频繁（HTTP 429）",
    "captcha_required": "量序登录要求图形验证码（网站可能已启用登录验证码）",
    "proxy": "代理连接失败，请检查过盾代理地址",
    "timeout": "量序请求超时",
    "network": "无法连接量序服务器",
    "session": "登录成功但未返回会话 Cookie，可能被网站验证拦截",
    "upstream": "量序上游接口返回异常 HTTP 状态",
    "invalid": "量序返回的数据格式不符合预期",
    "transport_missing": "缺少 curl_cffi（或脚本缺失），请确认容器镜像内已安装 curl_cffi",
    "script_missing": f"找不到 {TRANSPORT}",
    "timeout": "调用传输脚本超时",
    "bad_output": "传输脚本输出无法解析",
}


def usage_range():
    """Beijing-time inclusive 30-day range, matching the app's beijingUsageRange."""
    today = (datetime.now(timezone.utc) + timedelta(hours=8)).date()
    return (today - timedelta(days=29)).isoformat(), today.isoformat()


def run_usage_transport(payload):
    from_date, to_date = usage_range()
    return run_transport({
        **payload,
        "mode": "usage",
        "product": "antigravity",
        "from": from_date,
        "to": to_date,
    })


def print_transport_result(result):
    if result.get("ok") is True:
        usage = result.get("usage")
        if isinstance(usage, dict):
            total = usage.get("total")
            people = usage.get("people")
            shown = len(people) if isinstance(people, list) else 0
            rows = usage.get("personRows")
            if isinstance(total, dict):
                print(
                    f"  用量结果: 成功, 总额 {total.get('usd')} USD / {total.get('cny')} CNY, "
                    f"账号 {total.get('accounts')}, 请求 {total.get('requests')}, "
                    f"Tokens {total.get('tokens')}, 人数 {rows}（已取 {shown}）"
                )
            else:
                print(f"  用量结果: 成功, 总额无数据, 人数 {rows}（已取 {shown}）")
            return
        products = result.get("products")
        bills = result.get("bills")
        product_names = products if isinstance(products, list) else []
        total_rows = 0
        parts = []
        if isinstance(bills, dict):
            for name in product_names:
                rows = bills.get(name)
                count = len(rows) if isinstance(rows, list) else 0
                total_rows += count
                parts.append(f"{name}:{count}")
        print(f"  传输结果: 成功, 产品 {len(product_names)} 个, 账单共 {total_rows} 条")
        if parts:
            print(f"  各产品条数: {', '.join(parts)}")
    else:
        code = result.get("code")
        code_text = code if isinstance(code, str) else "(未知)"
        hint = TRANSPORT_HINTS.get(code_text, "")
        print(f"  传输结果: 失败, code={code_text}" + (f"（{hint}）" if hint else ""))


def check_proxy_egress(proxy):
    """Check whether the proxy keeps the same exit IP across two connections (IPs are never printed)."""
    print("\n[代理检查] 比较两次经过代理的出口 IP 是否一致（不显示 IP）")
    try:
        from curl_cffi import requests as cffi_requests
    except Exception as error:
        print(f"  无法导入 curl_cffi: {type(error).__name__}")
        return
    ips = []
    for index in (1, 2):
        try:
            session = cffi_requests.Session(impersonate="chrome")
            response = session.get(
                "https://www.cloudflare.com/cdn-cgi/trace",
                proxies={"http": proxy, "https": proxy} if proxy else None,
                timeout=20, allow_redirects=False,
            )
            match = re.search(r"^ip=([0-9a-fA-F:.]+)$", response.content.decode("utf-8", "replace"), re.M)
            if response.status_code == 200 and match:
                ips.append(match.group(1))
                print(f"  第 {index} 次: HTTP 200，已获取出口 IP（值不显示）")
            else:
                print(f"  第 {index} 次: HTTP {response.status_code}，未获取到出口 IP")
        except Exception as error:
            print(f"  第 {index} 次: 请求失败 ({type(error).__name__})")
    if len(ips) == 2:
        print("  两次出口 IP: " + ("一致" if ips[0] == ips[1] else "不一致（轮换代理会让 cf_clearance 失效）"))


def pick_chrome_profile(user_agent):
    match = re.search(r"Chrome/(\d+)", user_agent or "")
    if not match:
        return "chrome", None
    wanted = int(match.group(1))
    try:
        from curl_cffi.requests.impersonate import BrowserType
        names = [getattr(item, "name", "") for item in BrowserType]
    except Exception:
        return "chrome", wanted
    versions = {}
    for name in names:
        item = re.fullmatch(r"chrome(\d+)", name or "")
        if item:
            versions[int(item.group(1))] = name
    if not versions:
        return "chrome", wanted
    ordered = sorted(versions)
    lower = [version for version in ordered if version <= wanted]
    if lower:
        return versions[lower[-1]], wanted
    return versions[ordered[0]], wanted


def probe_transport_detail(username, password, proxy, user_agent, cookies, headers):
    """Replays the transport stages with sanitized output to locate an `invalid` result."""
    print("\n[诊断] 携带 clearance 后的量序请求阶段检查（只显示状态与字段结构，不显示字段值）")
    try:
        from curl_cffi import requests as cffi_requests
    except Exception as error:
        print(f"  无法导入 curl_cffi: {type(error).__name__}")
        return
    profile, major = pick_chrome_profile(user_agent)
    print(f"  clearance UA Chrome 主版本: {major if major else '(未识别)'}; TLS impersonate: {profile}")
    print("  保留的请求头关键项: " + ", ".join(
        name for name in ("accept-language", "sec-ch-ua", "sec-ch-ua-platform", "sec-fetch-site")
        if name in {str(key).lower() for key in headers}
    ) or "  保留的请求头关键项: (无)")
    try:
        session = cffi_requests.Session(impersonate=profile)
    except Exception:
        session = cffi_requests.Session(impersonate="chrome")
    if not proxy:
        try:
            from curl_cffi import CurlOpt
            session.curl_options = {CurlOpt.PROXY: "", CurlOpt.PROXYTYPE: 0}
        except Exception:
            pass
    session.headers.update(headers)
    session.headers["User-Agent"] = user_agent
    session.headers["Accept-Language"] = headers.get("accept-language", "zh-CN,zh;q=0.9,en;q=0.8")
    for name, value in cookies.items():
        session.cookies.set(name, value, domain=".bykey.ai", path="/")
    proxies = {"http": proxy, "https": proxy} if proxy else None

    def req(method, path, **kwargs):
        try:
            return session.request(
                method, ROOT + path, proxies=proxies, timeout=25,
                allow_redirects=False, verify=True, **kwargs,
            )
        except Exception as error:
            print(f"  {method} {path}: 请求异常 {type(error).__name__}")
            return None

    def summarize(label, response):
        if response is None:
            return None
        ctype = (response.headers.get("content-type") or "").lower()
        body = response.content
        print(
            f"  {label}: HTTP {response.status_code}, content-type={ctype or '(空)'}, "
            f"cf-mitigated={response.headers.get('cf-mitigated') or '(无)'}, 字节={len(body)}"
        )
        if "application/json" not in ctype:
            marker = body[:8192].lower()
            flags = [
                token.decode() for token in (
                    b"just a moment", b"cf-chl", b"challenge-platform",
                    b"enable javascript and cookies", b"checking your browser",
                ) if token in marker
            ]
            if flags:
                print(f"    -> HTML 命中 Cloudflare 标记: {', '.join(flags)}")
            else:
                print("    -> 非 JSON 响应（传输脚本会判定 invalid 或 challenge）")
            return None
        try:
            data = json.loads(body.decode("utf-8"))
        except Exception:
            print("    -> JSON 解析失败")
            return None
        if not isinstance(data, dict):
            print(f"    -> 顶层不是对象: {mask_type(data)}")
            return None
        keys = sorted(str(key) for key in data.keys())
        print(f"    -> 顶层字段: {', '.join(keys) or '(无)'}")
        return data

    if session.cookies.get("cf_clearance"):
        warm = req(
            "GET", "/",
            headers={"Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"},
        )
        summarize("GET / (clearance warm-up)", warm)
        names = sorted({getattr(cookie, "name", "") for cookie in session.cookies.jar})
        print(f"    -> 预热后 cookie 名称: {', '.join(n for n in names if n) or '(无)'}")

    login = req(
        "POST", "/api/auth/login", json={"username": username, "password": password},
        headers={"Accept": "application/json", "Origin": ROOT, "Referer": ROOT + "/"},
    )
    login_body = summarize("POST /api/auth/login", login)
    if login is not None and login.status_code in (400, 401, 403):
        print("    -> 登录被拒绝（传输脚本会判定 auth）")
    if login_body is not None:
        print(
            f"    -> user 字段类型: {mask_type(login_body.get('user'))}; "
            f"hub_session Cookie: {'有' if session.cookies.get('hub_session') else '无'}"
        )

    products = []
    products_response = req("GET", "/api/me/products", headers={"Accept": "application/json"})
    products_body = summarize("GET /api/me/products", products_response)
    if products_body is not None:
        items = products_body.get("items")
        print(f"    -> items 类型: {mask_type(items)}, 长度: {len(items) if isinstance(items, list) else '-'}")
        if isinstance(items, list):
            for index, item in enumerate(items[:20]):
                if not isinstance(item, dict):
                    print(f"    -> items[{index}] 不是对象: {mask_type(item)}")
                    continue
                product = item.get("product")
                item_keys = ", ".join(sorted(str(key) for key in item.keys()))
                shown = product if isinstance(product, str) and 0 < len(product) <= 40 else "(省略)"
                print(f"    -> items[{index}] 字段: {item_keys}; product 类型={mask_type(product)} 值={shown}")
                if isinstance(product, str) and 0 < len(product) <= 40:
                    products.append(product)

    for product in products[:5]:
        path = f"/api/me/bills?page=1&pageSize=100&product={quote(product)}"
        bill_response = req("GET", path, headers={"Accept": "application/json"})
        bill_body = summarize(f"GET /api/me/bills ({product})", bill_response)
        if bill_response is not None and bill_response.status_code == 400:
            print("    -> 400（传输脚本会用 pageSize=20 再试一次）")
        if bill_body is not None:
            items = bill_body.get("items")
            print(
                f"    -> items 类型: {mask_type(items)}, 长度: {len(items) if isinstance(items, list) else '-'}; "
                f"total={bill_body.get('total')!r} ({mask_type(bill_body.get('total'))}); "
                f"pageSize={bill_body.get('pageSize')!r} ({mask_type(bill_body.get('pageSize'))})"
            )
            if isinstance(items, list) and items:
                first = items[0]
                if isinstance(first, dict):
                    print(f"    -> 首条字段: {', '.join(sorted(str(key) for key in first.keys()))}")
                else:
                    print(f"    -> 首条不是对象: {mask_type(first)}")


def main():
    print("量序 / YesCaptcha 独立诊断（只输出状态与字段结构，不输出任何密钥、Cookie 或账单内容）")
    if not TRANSPORT.exists():
        print(f"找不到 {TRANSPORT}，请确认脚本位于容器 /app/scripts/ 下")
        return 1

    username = input("量序账号: ").strip()
    if not username:
        print("账号不能为空")
        return 1
    password = ask_secret("量序密码（不回显）: ")
    if not password:
        print("密码不能为空")
        return 1
    try:
        proxy = validate_proxy(ask_secret("代理地址（直连可选，过盾必填；http:// 或 socks5://，留空先直连；不回显）: "))
    except ValueError as error:
        print(f"代理配置无效: {error}")
        return 1
    print(f"代理: {'已配置' if proxy else '未配置（直连）'}")

    if proxy:
        check_proxy_egress(proxy)

    print("\n[1/3] 直连量序（不使用过盾）")
    direct = run_transport({"username": username, "password": password, "proxy": proxy})
    print_transport_result(direct)
    direct_usage = run_usage_transport({"username": username, "password": password, "proxy": proxy})
    print_transport_result(direct_usage)
    if direct.get("ok") is True and direct_usage.get("ok") is True:
        print("直连成功，无需 YesCaptcha。")
        return 0
    codes = {direct.get("code"), direct_usage.get("code")}
    if "challenge" not in codes:
        print("直连失败原因不是 Cloudflare 验证，诊断结束。")
        return 1

    print("\n[2/3] 直连遇到 Cloudflare 验证，测试 YesCaptcha")
    if not proxy:
        print("YesCaptcha 的 CloudFlareTaskS3 必须提供公网代理；过盾得到的 cf_clearance 与该代理出口绑定，")
        print("后续量序请求也会复用同一代理，因此不能留空。")
        while not proxy:
            try:
                proxy = validate_proxy(ask_secret("公网代理地址（必填，http:// 或 socks5://；不回显）: "))
            except ValueError as error:
                print(f"代理配置无效: {error}")
            if not proxy:
                print("过盾代理不能为空，请重新输入。")
        print("代理: 已配置")
    client_key = ask_secret("YesCaptcha Client Key（不回显）: ").strip()
    if not client_key or len(client_key) > 500 or any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in client_key):
        print("Client Key 格式无效")
        return 1
    node = input("YesCaptcha 节点 [intl/cn]（默认 intl）: ").strip().lower() or "intl"
    if node not in ("intl", "cn"):
        print("节点只能是 intl 或 cn")
        return 1
    base = "https://cn.yescaptcha.com" if node == "cn" else "https://api.yescaptcha.com"
    print(f"节点: {node}，接口: {base}")

    task = {
        "type": "CloudFlareTaskS3",
        "websiteURL": "https://agy.bykey.ai/",
        "proxy": proxy,
        "requiredCookies": ["cf_clearance"],
        "blockImage": True,
    }
    print("createTask 请求已发送（proxy: 已附带）")
    created = describe_response("createTask", post_json(base + "/createTask", {"clientKey": client_key, "task": task}))
    if created is None:
        return 1
    if not report_api_error(created):
        return 1
    task_id = created.get("taskId")
    if not isinstance(task_id, str) or len(task_id) < 8 or len(task_id) > 256 or any(ord(ch) < 33 or ord(ch) > 126 for ch in task_id):
        print(f"  taskId 无效（类型 {mask_type(task_id)}，长度 {len(task_id) if isinstance(task_id, str) else 0}）；应用会判定 captcha_invalidResponse")
        return 1
    print(f"  taskId: 已获取（长度 {len(task_id)}）")

    solution = None
    for attempt in range(1, MAX_POLLS + 1):
        time.sleep(POLL_SECONDS)
        print(f"getTaskResult 第 {attempt}/{MAX_POLLS} 次")
        polled = describe_response("getTaskResult", post_json(base + "/getTaskResult", {"clientKey": client_key, "taskId": task_id}))
        if polled is None:
            return 1
        if not report_api_error(polled):
            return 1
        status = polled.get("status")
        if status == "processing":
            print("  status=processing，继续等待")
            continue
        if status == "ready":
            solution = polled.get("solution")
            break
        print(f"  status 非 processing/ready（类型 {mask_type(status)}）；应用会判定 captcha_invalidResponse")
        return 1
    if solution is None:
        print("轮询超时，未得到 ready；对应应用报错 captcha_timeout")
        return 1

    print("\n[3/3] 校验 YesCaptcha solution 并携带 clearance 重试量序")
    issues, user_agent, cookies, headers = inspect_solution(solution)
    if issues:
        for issue in issues:
            print(f"  [不通过] {issue}")
        print("solution 校验失败；这正是应用报错 captcha_invalidResponse（“YesCaptcha 返回的数据不完整”）的原因。")
        return 1
    print("  solution 校验通过（user_agent / cookies(cf_clearance) 均有效；值不显示）")

    retry = run_transport({
        "username": username,
        "password": password,
        "proxy": proxy,
        "userAgent": user_agent,
        "cookies": cookies,
        "requestHeaders": headers,
    })
    print_transport_result(retry)
    retry_usage = run_usage_transport({
        "username": username,
        "password": password,
        "proxy": proxy,
        "userAgent": user_agent,
        "cookies": cookies,
        "requestHeaders": headers,
    })
    print_transport_result(retry_usage)
    if retry.get("ok") is True and retry_usage.get("ok") is True:
        print("携带 clearance 后量序查询成功。")
        return 0
    probe_transport_detail(username, password, proxy, user_agent, cookies, headers)
    print("携带 clearance 后仍然失败，请把以上脱敏输出发给开发排查。")
    return 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("\n已取消")
        sys.exit(130)
