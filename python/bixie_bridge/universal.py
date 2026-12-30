"""Universal connector runtime and streaming attachment transfer for Bixie Bridge."""

from __future__ import annotations

import asyncio
import hashlib
import inspect
import json
import re
from pathlib import Path
from collections.abc import Iterable, Mapping
from typing import Any

from .adapter import BridgeAdapter

_PLATFORM = re.compile(r"^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$")
_DEFAULT_MAX_FILE = 25 * 1024 * 1024
_DEFAULT_MAX_TOTAL = 50 * 1024 * 1024


class AttachmentTransferError(RuntimeError):
    def __init__(self, message: str, code: str = "ATTACHMENT_TRANSFER_FAILED", *, retryable: bool = False):
        super().__init__(message)
        self.code = code
        self.retryable = retryable


def _platform(value: Any, field: str) -> str:
    if not isinstance(value, str) or len(value) > 64 or not _PLATFORM.fullmatch(value):
        raise ValueError(f"{field} must be a safe platform identifier, such as discord, matador or matrix.")
    return value


def _descriptor(value: Mapping[str, Any]) -> dict[str, Any]:
    if not isinstance(value, Mapping):
        raise AttachmentTransferError("Attachment descriptor must be a mapping.", "INVALID_ATTACHMENT")
    raw_filename = str(value.get("filename") or value.get("name") or "")
    if re.search(r"[\/\\\x00-\x1f\x7f]", raw_filename):
        raise AttachmentTransferError("Attachment filename contains path separators or control characters.", "INVALID_FILENAME")
    filename = re.sub(r"\s+", " ", raw_filename).strip()[:255]
    if not filename or filename in {".", ".."}:
        raise AttachmentTransferError("Attachment filename is empty or unsafe.", "INVALID_FILENAME")
    content_type = str(value.get("content_type") or value.get("contentType") or "application/octet-stream").strip().lower()
    if not re.fullmatch(r"[a-z0-9.+-]+/[a-z0-9.+-]+", content_type):
        raise AttachmentTransferError("Attachment MIME type is invalid.", "INVALID_CONTENT_TYPE")
    size = value.get("size")
    if size is not None and (isinstance(size, bool) or not isinstance(size, int) or size < 0):
        raise AttachmentTransferError("Attachment size must be a non-negative integer.", "INVALID_SIZE")
    checksum = value.get("sha256")
    if checksum is not None:
        checksum = str(checksum).lower()
        if not re.fullmatch(r"[a-f0-9]{64}", checksum):
            raise AttachmentTransferError("Attachment SHA-256 is invalid.", "INVALID_CHECKSUM")
    result = {"filename": filename, "content_type": content_type}
    if value.get("id") is not None:
        result["id"] = str(value["id"])
    if size is not None:
        result["size"] = size
    if checksum:
        result["sha256"] = checksum
    if isinstance(value.get("url"), str):
        result["url"] = value["url"]
    return result


async def _maybe_await(value: Any) -> Any:
    return await value if inspect.isawaitable(value) else value


async def _chunks(value: Any):
    if isinstance(value, (bytes, bytearray, memoryview)):
        yield bytes(value)
        return
    if isinstance(value, str):
        raise AttachmentTransferError("Download stream cannot yield text.", "INVALID_DOWNLOAD_STREAM")
    if hasattr(value, "__aiter__"):
        async for chunk in value:
            if not isinstance(chunk, (bytes, bytearray, memoryview)):
                raise AttachmentTransferError("Download stream yielded a non-byte chunk.", "INVALID_DOWNLOAD_STREAM")
            yield bytes(chunk)
        return
    read = getattr(value, "read", None)
    if callable(read):
        while True:
            chunk = await _maybe_await(read(65536))
            if not chunk:
                break
            if not isinstance(chunk, (bytes, bytearray, memoryview)):
                raise AttachmentTransferError("Download stream yielded a non-byte chunk.", "INVALID_DOWNLOAD_STREAM")
            yield bytes(chunk)
        return
    if isinstance(value, Iterable):
        for chunk in value:
            if not isinstance(chunk, (bytes, bytearray, memoryview)):
                raise AttachmentTransferError("Download stream yielded a non-byte chunk.", "INVALID_DOWNLOAD_STREAM")
            yield bytes(chunk)
        return
    raise AttachmentTransferError("download() must return bytes, a file-like object or a byte iterable.", "INVALID_DOWNLOAD_STREAM")


class AttachmentTransferManager:
    """Generic streaming manager. Native connector callbacks handle authenticated I/O."""

    def __init__(
        self, *, download, upload,
        max_file_size_bytes: int = _DEFAULT_MAX_FILE,
        max_total_bytes: int = _DEFAULT_MAX_TOTAL,
        max_files: int = 10,
        allowed_mime_types: list[str] | None = None,
        max_retries: int = 1,
        retry_delay_seconds: float = 0.25,
        on_log=None,
    ):
        if not callable(download) or not callable(upload):
            raise TypeError("download and upload callbacks are required.")
        for name, value in (("max_file_size_bytes", max_file_size_bytes), ("max_total_bytes", max_total_bytes), ("max_files", max_files)):
            if isinstance(value, bool) or not isinstance(value, int) or value < 1:
                raise TypeError(f"{name} must be a positive integer.")
        if max_total_bytes < max_file_size_bytes:
            raise TypeError("max_total_bytes must be at least max_file_size_bytes.")
        if isinstance(max_retries, bool) or not isinstance(max_retries, int) or not 0 <= max_retries <= 5:
            raise TypeError("max_retries must be between 0 and 5.")
        if not 0 <= retry_delay_seconds <= 30:
            raise TypeError("retry_delay_seconds must be between 0 and 30.")
        if allowed_mime_types is not None and (not isinstance(allowed_mime_types, list) or any(not isinstance(x, str) for x in allowed_mime_types)):
            raise TypeError("allowed_mime_types must be a list or None.")
        self.download, self.upload = download, upload
        self.max_file_size_bytes, self.max_total_bytes, self.max_files = max_file_size_bytes, max_total_bytes, max_files
        self.allowed_mime_types, self.max_retries = allowed_mime_types, max_retries
        self.retry_delay_seconds, self.on_log = retry_delay_seconds, on_log
        self.stats = {"transferred": 0, "failed": 0, "bytes": 0, "retries": 0}

    def _log(self, level: str, event: str, **fields: Any) -> None:
        if callable(self.on_log):
            try:
                self.on_log({"level": level, "component": "attachment-transfer", "event": event, **fields})
            except Exception:
                pass

    def _mime_allowed(self, content_type: str) -> bool:
        if self.allowed_mime_types is None:
            return True
        return any(rule == content_type or (rule.endswith("/*") and content_type.startswith(rule[:-1])) for rule in self.allowed_mime_types)

    async def transfer_many(self, attachments: list[Mapping[str, Any]], context: Mapping[str, Any] | None = None) -> list[dict[str, Any]]:
        if not isinstance(attachments, list):
            raise TypeError("attachments must be a list.")
        if len(attachments) > self.max_files:
            raise AttachmentTransferError("Message exceeds max_files.", "TOO_MANY_FILES")
        descriptors = [_descriptor(item) for item in attachments]
        if sum(item.get("size", 0) for item in descriptors) > self.max_total_bytes:
            raise AttachmentTransferError("Message exceeds max_total_bytes.", "TOTAL_TOO_LARGE")
        base_context = dict(context or {})
        results, total = [], 0
        for item in descriptors:
            if not self._mime_allowed(item["content_type"]):
                raise AttachmentTransferError("Attachment MIME type is not allowed.", "MIME_NOT_ALLOWED")
            if item.get("size", 0) > self.max_file_size_bytes:
                raise AttachmentTransferError("Attachment exceeds max_file_size_bytes.", "FILE_TOO_LARGE")
            budget = min(self.max_file_size_bytes, self.max_total_bytes - total)
            results.append(await self._transfer_one(item, base_context, budget))
            total += results[-1]["size"]
        return results

    async def _transfer_one(self, item: dict[str, Any], context: dict[str, Any], budget: int) -> dict[str, Any]:
        identity = "|".join(str(value) for value in (
            context.get("event", {}).get("event_id", ""),
            context.get("target", {}).get("server_id", ""),
            context.get("target", {}).get("resource_id", ""),
            item.get("id", ""), item["filename"], item.get("size", ""),
        ))
        idempotency_key = hashlib.sha256(identity.encode("utf-8")).hexdigest()
        for attempt in range(self.max_retries + 1):
            try:
                downloaded = await _maybe_await(self.download(item, {**context, "attempt": attempt}))
                count, digest, consumed = 0, hashlib.sha256(), False

                async def stream():
                    nonlocal count, consumed
                    async for chunk in _chunks(downloaded):
                        count += len(chunk)
                        if count > budget:
                            raise AttachmentTransferError("Downloaded stream exceeds configured limits.", "FILE_TOO_LARGE")
                        digest.update(chunk)
                        yield chunk
                    consumed = True

                destination = await _maybe_await(self.upload({
                    "attachment": item, "filename": item["filename"], "content_type": item["content_type"],
                    "size": item.get("size"), "stream": stream(), "idempotency_key": idempotency_key,
                    "context": context,
                }))
                if not consumed:
                    raise AttachmentTransferError("upload() returned before consuming the full stream.", "STREAM_NOT_CONSUMED")
                if item.get("size") is not None and count != item["size"]:
                    raise AttachmentTransferError("Downloaded size differs from declared size.", "SIZE_MISMATCH")
                checksum = digest.hexdigest()
                if item.get("sha256") and checksum != item["sha256"]:
                    raise AttachmentTransferError("Downloaded checksum differs from source metadata.", "CHECKSUM_MISMATCH")
                self.stats["transferred"] += 1
                self.stats["bytes"] += count
                self._log("info", "transferred", filename=item["filename"], size=count, sha256=checksum)
                fallback = {"filename": item["filename"], "content_type": item["content_type"], "size": count, "sha256": checksum}
                return {"filename": item["filename"], "content_type": item["content_type"], "size": count,
                        "sha256": checksum, "destination": destination, "attachment": destination if destination is not None else fallback}
            except Exception as error:
                self.stats["failed"] += 1
                if not getattr(error, "retryable", False) or attempt >= self.max_retries:
                    raise
                self.stats["retries"] += 1
                self._log("warning", "retry", filename=item["filename"], attempt=attempt + 1)
                await asyncio.sleep(self.retry_delay_seconds * (attempt + 1))

    def diagnostics(self) -> dict[str, Any]:
        return {
            "limits": {"max_file_size_bytes": self.max_file_size_bytes, "max_total_bytes": self.max_total_bytes, "max_files": self.max_files},
            "stats": dict(self.stats),
        }


def create_universal_bridge(*, source, target, source_platform: str | None = None,
                            target_platform: str | None = None, config: Mapping[str, Any] | None = None, on_error=None):
    config = dict(config or {})
    source_platform = _platform(source_platform or config.get("source", {}).get("platform"), "source_platform")
    target_platform = _platform(target_platform or config.get("target", {}).get("platform"), "target_platform")
    if source_platform == target_platform:
        raise ValueError("Source and target platforms must be different.")
    if not callable(getattr(source, "connect", None)) or not callable(getattr(target, "connect", None)):
        raise TypeError("Both source.connect() and target.connect() are required.")
    for name in ("resolve_target", "translate", "deliver"):
        if not callable(getattr(target, name, None)):
            raise TypeError(f"target.{name}() is required.")

    limits = config.get("attachments", {})
    file_transfer = None
    if limits.get("enabled", False):
        if not callable(getattr(source, "download_attachment", None)) or not callable(getattr(target, "upload_attachment", None)):
            raise TypeError("File transfer is enabled but source.download_attachment() and target.upload_attachment() are required.")
        file_transfer = AttachmentTransferManager(
            download=source.download_attachment, upload=target.upload_attachment,
            max_file_size_bytes=limits.get("maxFileSizeBytes", _DEFAULT_MAX_FILE),
            max_total_bytes=limits.get("maxTotalBytes", _DEFAULT_MAX_TOTAL),
            max_files=limits.get("maxFiles", 10),
            allowed_mime_types=limits.get("allowedMimeTypes"),
            max_retries=limits.get("maxRetries", 1),
        )

    async def deliver(context):
        translation = dict(context["translation"])
        attachments = translation.get("attachments")
        if attachments is not None and not isinstance(attachments, list):
            raise TypeError("translation.attachments must be a list.")
        if attachments:
            if file_transfer is None:
                raise TypeError("This bridge has file attachments, but file transfer is disabled or no connector is configured.")
            moved = await file_transfer.transfer_many(attachments, context)
            translation["attachments"] = [item["attachment"] for item in moved]
            translation["attachment_transfer"] = {"count": len(moved), "total_bytes": sum(item["size"] for item in moved)}
        return await _maybe_await(target.deliver({**context, "translation": translation}))

    adapter = BridgeAdapter(
        source_platform=source_platform, target_platform=target_platform,
        resolve_target=target.resolve_target, translate=target.translate, deliver=deliver,
    )
    connected, closed = False, False

    async def handle_event(event):
        try:
            return await adapter.handle(event)
        except Exception as error:
            if callable(on_error):
                return await _maybe_await(on_error(error, event))
            raise

    async def connect():
        nonlocal connected
        if closed:
            raise RuntimeError("Bridge connection has been closed.")
        if connected:
            return adapter
        await _maybe_await(target.connect())
        try:
            await _maybe_await(source.connect(on_event=handle_event))
        except Exception:
            disconnect = getattr(target, "disconnect", None)
            if callable(disconnect):
                await _maybe_await(disconnect())
            raise
        connected = True
        return adapter

    async def close():
        nonlocal connected, closed
        if closed:
            return
        closed = True
        for driver in (source, target):
            disconnect = getattr(driver, "disconnect", None)
            if callable(disconnect):
                try:
                    await _maybe_await(disconnect())
                except Exception:
                    pass
        connected = False

    def diagnostics():
        return {
            **adapter.diagnostics(),
            "bridge": {"source": source_platform, "target": target_platform, "connected": connected},
            "files": file_transfer.diagnostics() if file_transfer else None,
        }

    return {"adapter": adapter, "connect": connect, "close": close, "diagnostics": diagnostics}


def create_bridge_config(project_name: str, source_platform: str = "discord", target_platform: str = "matador") -> dict[str, Any]:
    source_platform = _platform(source_platform, "source_platform")
    target_platform = _platform(target_platform, "target_platform")
    if source_platform == target_platform:
        raise ValueError("Source and target platforms must be different.")
    return {
        "spec": "bixie-bridge-config", "version": 1, "name": project_name[:100] or "my-bot",
        "source": {"platform": source_platform}, "target": {"platform": target_platform},
        "attachments": {
            "enabled": True, "maxFileSizeBytes": _DEFAULT_MAX_FILE, "maxTotalBytes": _DEFAULT_MAX_TOTAL,
            "maxFiles": 10, "allowedMimeTypes": None, "maxRetries": 1,
        },
        "notes": ["Do not put tokens in this file. Store credentials in environment variables or a secret manager."],
    }


_PY_TEMPLATE = "\n".join([
    "import json",
    "from pathlib import Path",
    "from bixie_bridge.universal import create_universal_bridge",
    'CONFIG = json.loads(Path(__file__).with_name("bixie-bridge.config.json").read_text(encoding="utf-8"))',
    "def create_bridge(*, source, target, on_error=None):",
    "    return create_universal_bridge(source=source, target=target, config=CONFIG, on_error=on_error)",
    "",
])


def install_bridge_scaffold(project_path: str | Path = ".", *, source_platform: str = "discord",
                            target_platform: str = "matador", force: bool = False) -> dict[str, Any]:
    root = Path(project_path).resolve()
    root.mkdir(parents=True, exist_ok=True)
    config = create_bridge_config(root.name, source_platform, target_platform)
    files = {
        "bixie-bridge.config.json": json.dumps(config, indent=2, ensure_ascii=False) + "\n",
        "bixie-bridge.py": _PY_TEMPLATE,
    }
    created, skipped = [], []
    for filename, content in files.items():
        destination = root / filename
        try:
            with destination.open("w" if force else "x", encoding="utf-8") as handle:
                handle.write(content)
            created.append(str(destination))
        except FileExistsError:
            if not force:
                skipped.append(str(destination))
            else:
                raise
    return {"project": str(root), "created": created, "skipped": skipped, "config": config}


def main() -> None:
    import argparse
    parser = argparse.ArgumentParser(prog="bixie-bridge")
    sub = parser.add_subparsers(dest="command", required=True)
    install = sub.add_parser("install", help="create the separate Bridge config and Python entry file")
    install.add_argument("project", nargs="?", default=".")
    install.add_argument("--from", dest="source", default="discord")
    install.add_argument("--to", dest="target", default="matador")
    install.add_argument("--force", action="store_true")
    args = parser.parse_args()
    result = install_bridge_scaffold(args.project, source_platform=args.source, target_platform=args.target, force=args.force)
    print("Bixie Bridge scaffold ready in " + result["project"])
    for item in result["created"]:
        print("  created " + item)
    for item in result["skipped"]:
        print("  kept existing " + item)
    print("Implement your native source/target drivers, then call bridge['connect']() inside your bot.")


if __name__ == "__main__":
    main()
