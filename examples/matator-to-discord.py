"""
Example host adapter for Matator (Python 3.11+).

Bridge does not import the Matador SDK or a Discord SDK. The host supplies
message registration, mapping lookup and the native Discord delivery callback.
"""
from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

from bixie_bridge import BridgeAdapter, create_envelope, matador_message_to_discord_payload


def attach_matator_to_discord(
    *,
    register_message_handler: Callable[[Callable[..., Any]], Any],
    resolve_discord_channel: Callable[..., Any],
    send_discord_message: Callable[..., Any],
    normalize_matador_message: Callable[[Any], Mapping[str, Any]],
    has_processed: Callable[..., Any] | None = None,
    record_processed: Callable[..., Any] | None = None,
    logger: Any = None,
) -> Callable[..., Any]:
    """
    Register a Matador message callback and return its handler.

    normalize_matador_message must return a plain mapping containing id,
    server_id and channel_id, plus optional content/cards/attachments/components.
    resolve_discord_channel receives (matador_server_id, matador_channel_id)
    and returns {"server_id": "...", "channel_id": "..."} or None.
    send_discord_message receives (discord_channel_id, discord_payload,
    bridge_event_id) and calls the host's existing Discord transport.
    """

    if not callable(register_message_handler):
        raise TypeError("register_message_handler must be callable.")
    if not callable(resolve_discord_channel) or not callable(send_discord_message):
        raise TypeError("Mapping and Discord delivery callbacks are required.")
    if not callable(normalize_matador_message):
        raise TypeError("normalize_matador_message must be callable.")

    async def resolve_target(source: Mapping[str, Any], event: Mapping[str, Any]):
        message = event["payload"]["message"]
        linked = resolve_discord_channel(source["server_id"], str(message["channel_id"]))
        if hasattr(linked, "__await__"):
            linked = await linked
        if linked is None:
            return None
        return {
            "platform": "discord",
            "server_id": str(linked["server_id"]),
            "resource_type": "channel",
            "resource_id": str(linked["channel_id"]),
        }

    async def deliver(context: Mapping[str, Any]):
        target = context["target"]
        translation = context["translation"]
        receipt = send_discord_message(
            target["resource_id"],
            translation["payload"],
            context["event"]["event_id"],
        )
        if hasattr(receipt, "__await__"):
            receipt = await receipt
        return receipt

    adapter = BridgeAdapter(
        source_platform="matador",
        target_platform="discord",
        resolve_target=resolve_target,
        translate=lambda event, _target: matador_message_to_discord_payload(event["payload"]["message"]),
        deliver=deliver,
        should_ignore=lambda event: bool(event["payload"].get("bridge_origin")),
        has_processed=has_processed,
        record_processed=record_processed,
        on_warnings=lambda warnings, context: (
            logger.warning(
                "[Bixie Bridge] Unsupported Matador message fields: %s (event %s)",
                warnings,
                context["event"]["event_id"],
            ) if logger else None
        ),
    )

    async def on_matador_message(native_message: Any):
        normalized = dict(normalize_matador_message(native_message))
        server_id = str(normalized.pop("server_id"))
        message_id = str(normalized["id"])
        event = create_envelope(
            event_type="message.created",
            source={
                "platform": "matador",
                "server_id": server_id,
                "resource_type": "message",
                "resource_id": message_id,
            },
            payload={"message": normalized},
        )
        return await adapter.handle(event)

    register_message_handler(on_matador_message)
    return on_matador_message
