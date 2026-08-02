from __future__ import annotations

import io
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import soundfile as sf
import torch
from qwen_tts import Qwen3TTSModel


MODEL_ID = os.environ.get("QWEN_TTS_MODEL", "Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice")
HOST = os.environ.get("QWEN_TTS_HOST", "127.0.0.1")
PORT = int(os.environ.get("QWEN_TTS_PORT", "8100"))
SUPPORTED_LANGUAGES = {
    "auto": "Auto",
    "chinese": "Chinese",
    "english": "English",
    "french": "French",
    "german": "German",
    "italian": "Italian",
    "japanese": "Japanese",
    "korean": "Korean",
    "portuguese": "Portuguese",
    "russian": "Russian",
    "spanish": "Spanish",
}


def log(event: str, **details: object) -> None:
    print(json.dumps({"service": "qwen3-tts", "event": event, **details}), flush=True)


class Runtime:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.device = os.environ.get("QWEN_TTS_DEVICE", "cuda:0" if torch.cuda.is_available() else "cpu")
        self.dtype = torch.bfloat16 if self.device.startswith("cuda") else torch.float32
        started = time.perf_counter()
        log("model.loading", model=MODEL_ID, device=self.device, dtype=str(self.dtype))
        self.model = Qwen3TTSModel.from_pretrained(
            MODEL_ID,
            device_map=self.device,
            dtype=self.dtype,
            attn_implementation=os.environ.get("QWEN_TTS_ATTENTION", "sdpa"),
        )
        log("model.ready", model=MODEL_ID, device=self.device, elapsedSeconds=round(time.perf_counter() - started, 2))

    def synthesize(self, payload: dict[str, object]) -> tuple[bytes, int]:
        text = str(payload.get("text", "")).strip()
        if not text or len(text) > 8000:
            raise ValueError("text must contain 1 to 8000 characters")
        speaker = str(payload.get("speaker", "Ryan")).strip()
        requested_language = str(payload.get("language", "English")).strip().lower()
        language = SUPPORTED_LANGUAGES.get(requested_language)
        if language is None:
            raise ValueError(f"unsupported language '{requested_language}'; use one of: {', '.join(SUPPORTED_LANGUAGES.values())}")
        instruct = str(payload.get("instruct", "")).strip()
        started = time.perf_counter()
        with self.lock, torch.inference_mode():
            wavs, sample_rate = self.model.generate_custom_voice(
                text=text,
                language=language,
                speaker=speaker,
                instruct=instruct,
            )
        audio = io.BytesIO()
        sf.write(audio, wavs[0], sample_rate, format="WAV", subtype="PCM_16")
        duration_ms = round(len(wavs[0]) / sample_rate * 1000)
        log("synthesis.completed", speaker=speaker, language=language, durationMs=duration_ms, elapsedSeconds=round(time.perf_counter() - started, 2))
        return audio.getvalue(), duration_ms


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
        self.send_json(200, {"status": "ready", "model": MODEL_ID, "device": self.runtime.device})

    def do_POST(self) -> None:
        if self.path != "/synthesize":
            self.send_json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 100_000:
                raise ValueError("invalid request size")
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise ValueError("JSON body must be an object")
            wav, duration_ms = self.runtime.synthesize(payload)
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(wav)))
            self.send_header("X-Audio-Duration-Ms", str(duration_ms))
            self.send_header("X-Qwen-Model", MODEL_ID)
            self.end_headers()
            self.wfile.write(wav)
        except (ValueError, json.JSONDecodeError) as error:
            self.send_json(400, {"error": str(error)})
        except Exception as error:
            log("synthesis.failed", error=repr(error))
            self.send_json(500, {"error": str(error)})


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
