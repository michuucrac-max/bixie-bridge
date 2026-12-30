"""SDK-neutral event router for Python host applications."""
# credits to nachikiu and ellie — contributor attribution only.

from __future__ import annotations

import inspect
import time
from collections import OrderedDict
from collections.abc import Callable, Mapping
from typing import Any

from .protocol import validate_envelope
from .task_queue import KeyedTaskQueue
from .diagnostics import create_diagnostic_report

_PLATFORMS = {"discord", "matador"}


class EventDeduplicator:
    """Small in-memory TTL cache. Persist processed IDs in the host database too."""

    def __init__(self, *, ttl_seconds: float = 600, max_entries: int = 20_000) -> None:
        if ttl_seconds <= 0 or max_entries < 1:
            raise ValueError("ttl_seconds and max_entries must be positive.")
        self.ttl_seconds = float(ttl_seconds)
        self.max_entries = int(max_entries)
        self._seen: OrderedDict[str, float] = OrderedDict()

    def has_or_remember(self, event_id: str, *, now: float | None = None) -> bool:
        if not isinstance(event_id, str) or not event_id.strip():
            raise TypeError("event_id must be a non-empty string.")
        current = time.monotonic() if now is None else float(now)
        for key, expiry in list(self._seen.items()):
            if expiry > current:
                continue
            self._seen.pop(key, None)
        key = event_id.strip()
        expiry = self._seen.get(key)
        if expiry is not None and expiry > current:
            self._seen.move_to_end(key)
            return True
        self._seen.pop(key, None)
        self._seen[key] = current + self.ttl_seconds
        while len(self._seen) > self.max_entries:
            self._seen.popitem(last=False)
        return False

    def forget(self, event_id: str) -> None:
        self._seen.pop(event_id, None)


async def _invoke(callback: Callable[..., Any], *args: Any) -> Any:
    result = callback(*args)
    if inspect.isawaitable(result):
        return await result
    return result


def _validate_target(ref: Mapping[str, Any], platform: str, resource_type: str) -> dict[str, str]:
    if not isinstance(ref, Mapping):
        raise TypeError("resolve_target must return a destination resource reference.")
    if ref.get("platform") != platform:
        raise TypeError("The destination reference has the wrong platform.")
    allowed_types = {"channel", "message"} if resource_type == "message" else {"channel", "message", "reaction"} if resource_type == "reaction" else {resource_type}
    if ref.get("resource_type") not in allowed_types:
        raise TypeError("The destination resource type is not valid for this source event.")
    target: dict[str, str] = {"platform": platform, "resource_type": str(ref["resource_type"])}
    for field in ("server_id", "resource_id"):
        value = ref.get(field)
        if not isinstance(value, str) or not value.strip():
            raise TypeError(f"The destination reference needs a non-empty {field}.")
        target[field] = value
    return target


def _warnings(translation: Mapping[str, Any]) -> list[str]:
    values: list[Any] = []
    metadata = translation.get("metadata")
    for value in (
        translation.get("warnings"),
        metadata.get("warnings") if isinstance(metadata, Mapping) else None,
        metadata.get("unsupported_permissions") if isinstance(metadata, Mapping) else None,
    ):
        if isinstance(value, list):
            values.extend(value)
    return list(dict.fromkeys(str(value) for value in values))


class BridgeAdapter:
    """Validate, deduplicate, translate and deliver events through host callbacks.

    The host provides ID mapping and the final native API call. Bridge never
    receives platform tokens or creates platform clients itself.
    """

    def __init__(
        self,
        *,
        source_platform: str,
        target_platform: str,
        resolve_target: Callable[..., Any],
        translate: Callable[..., Any],
        deliver: Callable[..., Any],
        should_ignore: Callable[..., Any] | None = None,
        has_processed: Callable[..., Any] | None = None,
        record_processed: Callable[..., Any] | None = None,
        on_warnings: Callable[..., Any] | None = None,
        deduplicator: EventDeduplicator | None = None,
        queue: KeyedTaskQueue | None = None,
    ) -> None:
        if source_platform not in _PLATFORMS or target_platform not in _PLATFORMS or source_platform == target_platform:
            raise ValueError("BridgeAdapter requires different source_platform and target_platform values.")
        for name, callback in (("resolve_target", resolve_target), ("translate", translate), ("deliver", deliver)):
            if not callable(callback):
                raise TypeError(f"{name} must be callable.")
        self.source_platform = source_platform
        self.target_platform = target_platform
        self.resolve_target = resolve_target
        self.translate = translate
        self.deliver = deliver
        self.should_ignore = should_ignore or (lambda *_: False)
        self.has_processed = has_processed or (lambda *_: False)
        self.record_processed = record_processed or (lambda *_: None)
        self.on_warnings = on_warnings or (lambda *_: None)
        self.deduplicator = deduplicator or EventDeduplicator()
        self.queue = queue or KeyedTaskQueue()
        self.stats = {"received": 0, "delivered": 0, "duplicate": 0, "ignored": 0, "unmapped": 0, "failed": 0, "checkpointFailures": 0}

    def diagnostics(self) -> dict[str, Any]:
        return create_diagnostic_report(platform=self.target_platform, connected=None, queue=self.queue,
            counters=self.stats, capabilities=("event.validate", "event.deduplicate", "event.translate", "event.route", "per-server-queue"))

    async def handle(self, value: Mapping[str, Any]) -> dict[str, Any]:
        event = validate_envelope(value)
        self.stats["received"] += 1
        if event["source"]["platform"] != self.source_platform:
            raise ValueError(f"This adapter accepts events from {self.source_platform} only.")

        event_id = event["event_id"]
        if await _invoke(self.should_ignore, event):
            self.stats["ignored"] += 1
            return {"status": "ignored", "event_id": event_id}
        if await _invoke(self.has_processed, event_id, event):
            self.stats["duplicate"] += 1
            return {"status": "duplicate", "event_id": event_id}
        if self.deduplicator.has_or_remember(event_id):
            self.stats["duplicate"] += 1
            return {"status": "duplicate", "event_id": event_id}

        try:
            target_value = await _invoke(self.resolve_target, event["source"], event)
            if target_value is None:
                self.deduplicator.forget(event_id)
                self.stats["unmapped"] += 1
                return {"status": "unmapped", "event_id": event_id}
            target = _validate_target(target_value, self.target_platform, event["source"]["resource_type"])
            translation = await _invoke(self.translate, event, target)
            if not isinstance(translation, Mapping):
                raise TypeError("translate must return a mapping with the converted payload.")
            warnings = _warnings(translation)
            if warnings:
                await _invoke(self.on_warnings, warnings, {"event": event, "target": target, "translation": translation})
            receipt = await self.queue.run(target["server_id"], lambda: _invoke(self.deliver,
                {"event": event, "target": target, "translation": translation}))
            try:
                await _invoke(self.record_processed, event_id, {"event": event, "target": target, "receipt": receipt})
            except Exception as error:
                self.stats["delivered"] += 1
                self.stats["checkpointFailures"] += 1
                return {
                    "status": "delivered_uncheckpointed",
                    "event_id": event_id,
                    "target": target,
                    "warnings": warnings,
                    "receipt": receipt,
                    "checkpoint_error": str(error),
                }
            self.stats["delivered"] += 1
            return {
                "status": "delivered",
                "event_id": event_id,
                "target": target,
                "warnings": warnings,
                "receipt": receipt,
            }
        except Exception:
            self.stats["failed"] += 1
            self.deduplicator.forget(event_id)
            raise
