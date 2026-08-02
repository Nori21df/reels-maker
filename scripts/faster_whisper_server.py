from __future__ import annotations

import base64
import io
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from faster_whisper import WhisperModel


MODEL_ID = os.environ.get("FASTER_WHISPER_MODEL", "small.en")
HOST = os.environ.get("FASTER_WHISPER_HOST", "127.0.0.1")
PORT = int(os.environ.get("FASTER_WHISPER_PORT", "8101"))
DEVICE = os.environ.get("FASTER_WHISPER_DEVICE", "cpu")
COMPUTE_TYPE = os.environ.get("FASTER_WHISPER_COMPUTE_TYPE", "int8")
DOWNLOAD_ROOT = os.environ.get("FASTER_WHISPER_DOWNLOAD_ROOT", r"E:\OmniVoice\models\faster-whisper")
CPU_THREADS = int(os.environ.get("FASTER_WHISPER_CPU_THREADS", str(min(8, os.cpu_count() or 4))))


def log(event: str, **details: object) -> None:
    print(json.dumps({"service": "faster-whisper", "event": event, **details}), flush=True)


class Runtime:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        started = time.perf_counter()
        log("model.loading", model=MODEL_ID, device=DEVICE, computeType=COMPUTE_TYPE, cpuThreads=CPU_THREADS)
        self.model = WhisperModel(
            MODEL_ID,
            device=DEVICE,
            compute_type=COMPUTE_TYPE,
            cpu_threads=CPU_THREADS,
            download_root=DOWNLOAD_ROOT,
        )
        log("model.ready", model=MODEL_ID, device=DEVICE, computeType=COMPUTE_TYPE, elapsedSeconds=round(time.perf_counter() - started, 2))

    def align(self, payload: dict[str, object]) -> list[dict[str, object]]:
        encoded = str(payload.get("audioBase64", ""))
        if not encoded:
            raise ValueError("audioBase64 is required")
        try:
            wav = base64.b64decode(encoded, validate=True)
        except ValueError as error:
            raise ValueError("audioBase64 is invalid") from error
        if len(wav) > 50_000_000:
            raise ValueError("audio exceeds 50 MB")
        requested_language = str(payload.get("language", "English")).strip().lower()
        language = "en" if MODEL_ID.endswith(".en") else {"english": "en", "korean": "ko"}.get(requested_language)
        started = time.perf_counter()
        with self.lock:
            segments, info = self.model.transcribe(
                io.BytesIO(wav),
                language=language,
                beam_size=1,
                best_of=1,
                word_timestamps=True,
                vad_filter=True,
                condition_on_previous_text=False,
            )
            words = []
            for segment in segments:
                for word in segment.words or []:
                    text = word.word.strip()
                    if not text or word.start is None or word.end is None:
                        continue
                    start_ms = round(float(word.start) * 1000)
                    end_ms = round(float(word.end) * 1000)
                    if end_ms <= start_ms:
                        continue
                    words.append({
                        "text": text,
                        "startMs": start_ms,
                        "endMs": end_ms,
                        "confidence": round(float(word.probability), 4),
                    })
        if not words:
            raise RuntimeError("faster-whisper returned no word timestamps")
        log("alignment.completed", model=MODEL_ID, language=info.language, durationSeconds=round(info.duration, 2), wordCount=len(words), elapsedSeconds=round(time.perf_counter() - started, 2))
        return words


class Handler(BaseHTTPRequestHandler):
    runtime: Runtime

    def log_message(self, _format: str, *_args: object) -> None:
        return

    def send_json(self, status: int, body: dict[str, object]) -> None:
        encoded = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def do_GET(self) -> None:
        if self.path != "/health":
            self.send_json(404, {"error": "not found"})
            return
        self.send_json(200, {"status": "ready", "model": MODEL_ID, "device": DEVICE, "computeType": COMPUTE_TYPE})

    def do_POST(self) -> None:
        if self.path != "/align":
            self.send_json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 75_000_000:
                raise ValueError("invalid request size")
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise ValueError("JSON body must be an object")
            self.send_json(200, {"words": self.runtime.align(payload), "model": MODEL_ID})
        except (ValueError, json.JSONDecodeError) as error:
            self.send_json(400, {"error": str(error)})
        except Exception as error:
            log("alignment.failed", error=repr(error))
            try:
                self.send_json(500, {"error": str(error)})
            except (BrokenPipeError, ConnectionResetError):
                log("response.disconnected")


def main() -> None:
    Handler.runtime = Runtime()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    log("server.listening", url=f"http://{HOST}:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("server.stopping")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
