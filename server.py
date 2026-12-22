import json
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlparse
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

PORT = int(os.environ.get("PORT", "8000"))
OXFORD_LANGUAGE = os.environ.get("OXFORD_LANGUAGE", "en-gb")
OXFORD_APP_ID = os.environ.get("OXFORD_APP_ID", "")
OXFORD_APP_KEY = os.environ.get("OXFORD_APP_KEY", "")
OXFORD_API_ROOT = os.environ.get(
    "OXFORD_API_ROOT",
    "https://od-api-sandbox.oxforddictionaries.com:443/api/v2",
)


def find_pronunciations(payload):
    phonetics = []
    for result in payload.get("results", []):
        for lexical_entry in result.get("lexicalEntries", []):
            for pronunciation in lexical_entry.get("pronunciations", []):
                ipa = pronunciation.get("phoneticSpelling")
                if ipa:
                    phonetics.append({
                        "ipa": ipa,
                        "dialect": pronunciation.get("dialects", []),
                        "audio": pronunciation.get("audioFile"),
                    })
    unique = []
    seen = set()
    for item in phonetics:
        key = item["ipa"]
        if key not in seen:
            seen.add(key)
            unique.append(item)
    return unique


class AppHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/oxford":
            self.handle_oxford(parsed)
            return
        super().do_GET()

    def handle_oxford(self, parsed):
        word = parse_qs(parsed.query).get("word", [""])[0].strip()
        if not word:
            self.send_json(400, {"error": "Missing word parameter."})
            return
        if not OXFORD_APP_ID or not OXFORD_APP_KEY:
            self.send_json(503, {
                "error": "Oxford API credentials are not configured.",
                "required": ["OXFORD_APP_ID", "OXFORD_APP_KEY"],
            })
            return

        word_id = quote(word.lower().replace(" ", "-"), safe="-")
        url = f"{OXFORD_API_ROOT}/entries/{OXFORD_LANGUAGE}/{word_id}"
        request = Request(url, headers={
            "app_id": OXFORD_APP_ID,
            "app_key": OXFORD_APP_KEY,
            "Accept": "application/json",
        })
        try:
            with urlopen(request, timeout=12) as response:
                payload = json.loads(response.read().decode("utf-8"))
            self.send_json(200, {
                "word": word,
                "language": OXFORD_LANGUAGE,
                "pronunciations": find_pronunciations(payload),
            })
        except HTTPError as error:
            self.send_json(error.code, {"error": f"Oxford API returned HTTP {error.code}."})
        except URLError:
            self.send_json(502, {"error": "Could not reach the Oxford API."})
        except Exception:
            self.send_json(502, {"error": "Oxford API response could not be processed."})

    def end_headers(self):
        self.send_header("Permissions-Policy", "microphone=*")
        super().end_headers()

    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), AppHandler)
    print(f"Aevlys AI is running at http://localhost:{PORT}/")
    server.serve_forever()
