#!/usr/bin/env python3
"""Unit & HTTP integration tests for media_store.py and server.py media routes."""

import http.client
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from urllib.parse import quote

BIN = os.path.dirname(os.path.abspath(__file__))
if BIN not in sys.path:
    sys.path.insert(0, BIN)

import media_store  # noqa: E402
import server  # noqa: E402


class TestMediaStore(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="herdr-media-test-")
        self.html_dir = os.path.join(self.tmp, "html")
        self.video_dir = os.path.join(self.tmp, "video")
        self.cache_dir = os.path.join(self.tmp, "cache")
        os.makedirs(self.html_dir)
        os.makedirs(self.video_dir)
        os.makedirs(self.cache_dir)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_safe_join_blocks_traversal_and_dotfiles(self):
        outside = os.path.join(self.tmp, "secret.txt")
        with open(outside, "w", encoding="utf-8") as fh:
            fh.write("nope")
        link = os.path.join(self.html_dir, "escape.html")
        os.symlink(outside, link)

        self.assertIsNone(media_store.safe_join(self.html_dir, "../secret.txt"))
        self.assertIsNone(media_store.safe_join(self.html_dir, "a/../../secret.txt"))
        self.assertIsNone(media_store.safe_join(self.html_dir, ".hidden.html"))
        self.assertIsNone(media_store.safe_join(self.html_dir, "sub/.env"))
        self.assertIsNone(media_store.safe_join(self.html_dir, "escape.html"))
        self.assertIsNone(media_store.safe_join(self.html_dir, "a\x00b.html"))

        good = os.path.join(self.html_dir, "ok.html")
        with open(good, "w", encoding="utf-8") as fh:
            fh.write("<h1>ok</h1>")
        self.assertEqual(media_store.safe_join(self.html_dir, "ok.html"), os.path.realpath(good))

    def test_list_html_extracts_title_description_date_and_folders(self):
        os.makedirs(os.path.join(self.html_dir, "aidt"))
        with open(os.path.join(self.html_dir, "aidt", "2026-12-08-release-picks.html"), "w", encoding="utf-8") as fh:
            fh.write(
                '<!doctype html><html><head><title>AIDT 릴리즈 노트 &amp; 픽</title>'
                '<meta name="description" content="핵심 변경 요약"></head><body></body></html>'
            )
        with open(os.path.join(self.html_dir, "hello.html"), "w", encoding="utf-8") as fh:
            fh.write("<html><body><h1>안녕하세요</h1></body></html>")
        with open(os.path.join(self.html_dir, ".secret.html"), "w", encoding="utf-8") as fh:
            fh.write("<title>Hidden</title>")

        res = media_store.list_html(root=self.html_dir, force=True)
        paths = {it["path"]: it for it in res["items"]}
        self.assertIn("aidt/2026-12-08-release-picks.html", paths)
        self.assertIn("hello.html", paths)
        self.assertNotIn(".secret.html", paths)

        pick = paths["aidt/2026-12-08-release-picks.html"]
        self.assertEqual(pick["title"], "AIDT 릴리즈 노트 & 픽")
        self.assertEqual(pick["description"], "핵심 변경 요약")
        self.assertEqual(pick["date"], "2026-12-08")
        self.assertEqual(pick["folder"], "aidt")
        self.assertEqual(paths["hello.html"]["title"], "안녕하세요")
        self.assertEqual({f["name"]: f["count"] for f in res["folders"]}, {"aidt": 1, "": 1})

    def test_list_video_categories_and_series_natural_order(self):
        # Root standalone
        with open(os.path.join(self.video_dir, "intro.mp4"), "wb") as fh:
            fh.write(b"0000")
        # 1-level category standalone + subtitle
        cat = os.path.join(self.video_dir, "영화")
        os.makedirs(cat)
        with open(os.path.join(cat, "demo.mp4"), "wb") as fh:
            fh.write(b"1111")
        with open(os.path.join(cat, "demo.ko.srt"), "w", encoding="utf-8") as fh:
            fh.write("1\n00:00:01,000 --> 00:00:03,500\n안녕\n")
        # 2-level series with natural episode ordering
        series = os.path.join(self.video_dir, "강의", "리액트 입문")
        os.makedirs(series)
        for name in ("ep10.mp4", "ep2.mp4", "ep1.mp4"):
            with open(os.path.join(series, name), "wb") as fh:
                fh.write(b"2222")
        with open(os.path.join(series, "meta.json"), "w", encoding="utf-8") as fh:
            json.dump({"title": "리액트 마스터", "description": "실전 강의", "tags": ["React", "Frontend"]}, fh)

        res = media_store.list_video(root=self.video_dir, cache_dir=self.cache_dir, force=True)
        by_id = {it["id"]: it for it in res["items"]}

        self.assertIn("v:intro.mp4", by_id)
        self.assertEqual(by_id["v:intro.mp4"]["category"], "")

        movie = by_id["v:영화/demo.mp4"]
        self.assertEqual(movie["type"], "movie")
        self.assertEqual(movie["category"], "영화")
        self.assertEqual(len(movie["subtitles"]), 1)
        self.assertEqual(movie["subtitles"][0]["label"], "한국어")

        ser = by_id["s:강의/리액트 입문"]
        self.assertEqual(ser["type"], "series")
        self.assertEqual(ser["title"], "리액트 마스터")
        self.assertEqual(ser["episodeCount"], 3)
        self.assertEqual([e["name"] for e in ser["episodes"]], ["ep1.mp4", "ep2.mp4", "ep10.mp4"])

    def test_srt_to_vtt(self):
        srt = "\ufeff1\r\n00:00:01,250 --> 00:00:04,500\r\n첫 줄\r\n"
        vtt = media_store.srt_to_vtt(srt)
        self.assertTrue(vtt.startswith("WEBVTT\n\n"))
        self.assertIn("00:00:01.250 --> 00:00:04.500", vtt)
        self.assertIn("첫 줄", vtt)

    def test_parse_range(self):
        self.assertIsNone(media_store.parse_range(None, 100))
        self.assertEqual(media_store.parse_range("bytes=0-9", 100), (0, 9))
        self.assertEqual(media_store.parse_range("bytes=50-", 100), (50, 99))
        self.assertEqual(media_store.parse_range("bytes=-10", 100), (90, 99))
        self.assertEqual(media_store.parse_range("bytes=100-120", 100), "invalid")
        self.assertEqual(media_store.parse_range("bytes=20-10", 100), "invalid")
        self.assertEqual(media_store.parse_range("items=0-5", 100), "invalid")


class TestServerMediaRoutes(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="herdr-srv-test-")
        self.html_dir = os.path.join(self.tmp, "html")
        self.video_dir = os.path.join(self.tmp, "video")
        os.makedirs(os.path.join(self.html_dir, "aidt"))
        os.makedirs(os.path.join(self.video_dir, "클립"))

        with open(os.path.join(self.html_dir, "aidt", "doc.html"), "w", encoding="utf-8") as fh:
            fh.write("<title>테스트 문서</title><img src='pic.png'>")
        with open(os.path.join(self.html_dir, "aidt", "pic.png"), "wb") as fh:
            fh.write(b"\x89PNG\r\n\x1a\nfakepng")

        self.video_bytes = bytes(range(256)) * 4  # 1024 bytes
        with open(os.path.join(self.video_dir, "클립", "샘플.mp4"), "wb") as fh:
            fh.write(self.video_bytes)
        with open(os.path.join(self.video_dir, "클립", "샘플.srt"), "w", encoding="utf-8") as fh:
            fh.write("1\n00:00:00,000 --> 00:00:02,000\n테스트 자막\n")

        self.prev_html = os.environ.get("HERDR_HTML_DIR")
        self.prev_video = os.environ.get("HERDR_VIDEO_DIR")
        os.environ["HERDR_HTML_DIR"] = self.html_dir
        os.environ["HERDR_VIDEO_DIR"] = self.video_dir

        self.srv = server.Server(("127.0.0.1", 0), server.Handler)
        self.srv.hosts = set()
        self.srv.token = "a" * 32
        self.port = self.srv.server_address[1]
        self.thread = threading.Thread(target=self.srv.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        if self.prev_html is None:
            os.environ.pop("HERDR_HTML_DIR", None)
        else:
            os.environ["HERDR_HTML_DIR"] = self.prev_html
        if self.prev_video is None:
            os.environ.pop("HERDR_VIDEO_DIR", None)
        else:
            os.environ["HERDR_VIDEO_DIR"] = self.prev_video
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _req(self, method, path, headers=None, timeout=15):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=timeout)
        conn.request(method, path, headers=headers or {})
        resp = conn.getresponse()
        body = resp.read()
        hdrs = dict(resp.getheaders())
        conn.close()
        return resp.status, hdrs, body

    def test_cookie_auth_raw_html_and_video_range_streaming(self):
        # 1. Unauthenticated /raw/ returns 401
        code, _, _ = self._req("GET", "/raw/html/aidt/doc.html")
        self.assertEqual(code, 401)

        # 2. Issue HttpOnly cookie via POST /api/media/session
        code, hdrs, body = self._req("POST", "/api/media/session", {"X-Agent-Dash-Token": self.srv.token})
        self.assertEqual(code, 200)
        set_cookie = hdrs.get("Set-Cookie", "")
        self.assertIn("herdr_media=", set_cookie)
        self.assertIn("HttpOnly", set_cookie)
        self.assertIn("Path=/raw/", set_cookie)
        cookie_pair = set_cookie.split(";", 1)[0]

        # 3. Relative HTML & sibling PNG work with cookie only
        code, hdrs, body = self._req("GET", "/raw/html/aidt/doc.html", {"Cookie": cookie_pair})
        self.assertEqual(code, 200)
        self.assertIn("text/html", hdrs["Content-Type"])
        self.assertIn(b"pic.png", body)

        code, hdrs, body = self._req("GET", "/raw/html/aidt/pic.png", {"Cookie": cookie_pair})
        self.assertEqual(code, 200)
        self.assertEqual(hdrs["Content-Type"], "image/png")

        # 4. Path traversal blocked
        code, _, _ = self._req("GET", "/raw/html/../../etc/passwd", {"Cookie": cookie_pair})
        self.assertEqual(code, 404)

        # 5. Video HEAD & HTTP 206 Partial Content with Korean filename
        vpath = "/raw/video/" + quote("클립/샘플.mp4")
        code, hdrs, body = self._req("HEAD", vpath, {"Cookie": cookie_pair})
        self.assertEqual(code, 200)
        self.assertEqual(hdrs["Accept-Ranges"], "bytes")
        self.assertEqual(hdrs["Content-Length"], str(len(self.video_bytes)))
        self.assertEqual(body, b"")

        code, hdrs, body = self._req("GET", vpath, {"Cookie": cookie_pair, "Range": "bytes=100-199"})
        self.assertEqual(code, 206)
        self.assertEqual(hdrs["Content-Range"], f"bytes 100-199/{len(self.video_bytes)}")
        self.assertEqual(body, self.video_bytes[100:200])

        code, _, _ = self._req("GET", vpath, {"Cookie": cookie_pair, "Range": "bytes=5000-6000"})
        self.assertEqual(code, 416)

        # 6. Subtitle SRT -> WebVTT conversion
        spath = "/raw/sub/" + quote("클립/샘플.srt")
        code, hdrs, body = self._req("GET", spath, {"Cookie": cookie_pair})
        self.assertEqual(code, 200)
        self.assertIn("text/vtt", hdrs["Content-Type"])
        self.assertTrue(body.decode("utf-8").startswith("WEBVTT"))

        # 7. Real Chrome HTML thumbnail test if Chrome is available
        if media_store.find_chrome():
            code, hdrs, body = self._req("GET", "/raw/html-thumb/aidt/doc.html", {"Cookie": cookie_pair})
            self.assertEqual(code, 200)
            self.assertIn(hdrs["Content-Type"], ("image/jpeg", "image/png"))
            self.assertGreater(len(body), 500)

        # 8. Real ffmpeg thumbnail test if ffmpeg is available
        if shutil.which("ffmpeg"):
            real_mp4 = os.path.join(self.video_dir, "클립", "real.mp4")
            subprocess.run(
                [
                    "ffmpeg", "-y", "-f", "lavfi", "-i", "color=c=red:s=320x180:d=1",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", real_mp4,
                ],
                capture_output=True, check=True, timeout=15,
            )
            tpath = "/raw/thumb/" + quote("클립/real.mp4")
            code, hdrs, body = self._req("GET", tpath, {"Cookie": cookie_pair})
            self.assertEqual(code, 200)
            self.assertEqual(hdrs["Content-Type"], "image/jpeg")
            self.assertTrue(body.startswith(b"\xff\xd8"))


if __name__ == "__main__":
    unittest.main()
