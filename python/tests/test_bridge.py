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


if __name__ == "__main__":
    unittest.main()
