from __future__ import annotations

import unittest

from bixie_bridge import (
    create_envelope,
    discord_channel_to_matador,
    discord_role_to_matador,
    matador_channel_to_discord,
    matador_role_to_discord,
    translate_discord_permissions,
    translate_matador_permissions,
    validate_envelope,
)


class BridgeProtocolTests(unittest.TestCase):
    def test_envelope_round_trip(self) -> None:
        event = create_envelope(
            event_type="role.updated",
            source={
                "platform": "discord",
                "server_id": "guild-1",
                "resource_type": "role",
                "resource_id": "role-1",
            },
            payload={"name": "Helpers"},
            event_id="event-1",
        )
        self.assertEqual(event["spec"], "bixie-bridge")
        self.assertEqual(validate_envelope(event), event)

    def test_rejects_unknown_event(self) -> None:
        with self.assertRaises(ValueError):
            create_envelope(
                event_type="unknown.action",
                source={
                    "platform": "discord",
                    "server_id": "guild-1",
                    "resource_type": "role",
                    "resource_id": "role-1",
                },
                payload={},
            )

    def test_permission_translation_is_bidirectional(self) -> None:
        matador = translate_discord_permissions(str(1 << 3))
        self.assertEqual(matador["bitfield"], "1")
        self.assertEqual(matador["unsupported"], [])
        discord = translate_matador_permissions(matador["bitfield"])
        self.assertEqual(discord["bitfield"], str(1 << 3))

    def test_unsupported_permissions_are_reported(self) -> None:
        result = translate_discord_permissions(str(1 << 12))
        self.assertEqual(result["bitfield"], "0")
        self.assertEqual(result["unsupported"], ["BIT_12"])

    def test_boolean_is_not_a_permission_mask(self) -> None:
        with self.assertRaises(TypeError):
            translate_discord_permissions(True)

    def test_role_conversion_in_both_directions(self) -> None:
        discord = discord_role_to_matador({
            "id": "discord-role",
            "name": "Helpers",
            "permissions": str((1 << 3) | (1 << 28)),
            "colour": 0x8B5CF6,
            "hoist": True,
        })
        self.assertEqual(discord["payload"]["permissions"], str((1 << 0) | (1 << 2)))
        self.assertEqual(discord["payload"]["color"], "#8B5CF6")
        back = matador_role_to_discord({
            "id": "matador-role",
            **discord["payload"],
        })
        self.assertEqual(back["payload"]["permissions"], str((1 << 3) | (1 << 28)))
        self.assertEqual(back["payload"]["color"], 0x8B5CF6)

    def test_channel_conversion_and_unknown_types(self) -> None:
        result = discord_channel_to_matador({
            "id": "d-channel", "name": "general", "type": 0, "parent_id": "d-category"
        }, target_parent_id="m-category")
        self.assertEqual(result["payload"]["kind"], "text")
        self.assertEqual(result["payload"]["parent_id"], "m-category")
        self.assertIsNone(discord_channel_to_matador({"name": "unknown", "type": 1})["payload"])
        reverse = matador_channel_to_discord({"name": "voice", "kind": "voice"})
        self.assertEqual(reverse["payload"]["type"], 2)


class MessageTranslatorTests(unittest.TestCase):
    def test_discord_message_to_matador_cards(self) -> None:
        from bixie_bridge import discord_message_to_matador_cards

        result = discord_message_to_matador_cards({
            "id": "d-message",
            "channel_id": "d-channel",
            "author": {"id": "d-user", "username": "Nachi"},
            "content": "Hello from Discord",
            "embeds": [{"title": "Notice", "description": "Welcome", "color": 0x8B5CF6}],
            "attachments": [{"id": "f1", "filename": "hello.txt", "content_type": "text/plain", "size": 4}],
        })
        self.assertEqual(result["cards"][0]["text"], "Hello from Discord")
        self.assertEqual(result["cards"][1]["color"], "#8B5CF6")
        self.assertEqual(result["attachments"][0]["filename"], "hello.txt")

    def test_matador_message_to_discord_payload(self) -> None:
        from bixie_bridge import matador_message_to_discord_payload

        result = matador_message_to_discord_payload({
            "id": "m-message",
            "channel_id": "m-channel",
            "cards": [{"title": "Notice", "text": "Welcome", "color": "#8B5CF6"}],
        })
        self.assertEqual(result["payload"]["embeds"][0]["title"], "Notice")
        self.assertEqual(result["payload"]["embeds"][0]["color"], 0x8B5CF6)


class BridgeAdapterTests(unittest.IsolatedAsyncioTestCase):
    async def test_adapter_routes_message_to_destination_channel_and_deduplicates(self) -> None:
        from bixie_bridge import BridgeAdapter

        delivered: list[dict[str, object]] = []
        processed: set[str] = set()

        async def resolve_target(source, event):
            return {
                "platform": "discord",
                "server_id": "d-server",
                "resource_type": "channel",
                "resource_id": "d-channel",
            }

        async def deliver(context):
            delivered.append(context)
            return {"id": "delivery-1"}

        adapter = BridgeAdapter(
            source_platform="matador",
            target_platform="discord",
            resolve_target=resolve_target,
            translate=lambda event, target: {"payload": {"content": "hello"}, "metadata": {"warnings": []}},
            deliver=deliver,
            has_processed=lambda event_id, event: event_id in processed,
            record_processed=lambda event_id, context: processed.add(event_id),
        )
        event = create_envelope(
            event_type="message.created",
            source={
                "platform": "matador",
                "server_id": "m-server",
                "resource_type": "message",
                "resource_id": "m-message",
            },
            payload={"text": "hello"},
            event_id="python-adapter-event",
        )

        result = await adapter.handle(event)
        self.assertEqual(result["status"], "delivered")
        self.assertEqual(result["target"]["resource_type"], "channel")
        self.assertEqual(len(delivered), 1)
        self.assertEqual((await adapter.handle(event))["status"], "duplicate")
        self.assertEqual(len(delivered), 1)

    async def test_adapter_releases_failed_event_for_retry(self) -> None:
        from bixie_bridge import BridgeAdapter

        attempts = 0

        async def deliver(context):
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                raise RuntimeError("temporary delivery failure")
            return {"id": "ok"}

        adapter = BridgeAdapter(
            source_platform="discord",
            target_platform="matador",
            resolve_target=lambda source, event: {
                "platform": "matador",
                "server_id": "m-server",
                "resource_type": "channel",
                "resource_id": "m-channel",
            },
            translate=lambda event, target: {"cards": [{"title": "hello"}]},
            deliver=deliver,
        )
        event = create_envelope(
            event_type="message.created",
            source={
                "platform": "discord",
                "server_id": "d-server",
                "resource_type": "message",
                "resource_id": "d-message",
            },
            payload={"text": "hello"},
            event_id="python-retry-event",
        )

        with self.assertRaisesRegex(RuntimeError, "temporary delivery failure"):
            await adapter.handle(event)
        self.assertEqual((await adapter.handle(event))["status"], "delivered")
        self.assertEqual(attempts, 2)


if __name__ == "__main__":
    unittest.main()
