from __future__ import annotations

import unittest

from bixie_bridge import (
    create_envelope,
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


if __name__ == "__main__":
    unittest.main()
