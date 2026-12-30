from __future__ import annotations

import asyncio
import json
import tempfile
import unittest
from pathlib import Path

from bixie_bridge import create_envelope
from bixie_bridge.universal import (
    AttachmentTransferError,
    AttachmentTransferManager,
    create_universal_bridge,
    install_bridge_scaffold,
)


class UniversalTransferTests(unittest.IsolatedAsyncioTestCase):
    async def test_streams_file_and_returns_destination_reference(self):
        uploaded = {}

        async def download(attachment, context):
            return b"portable"

        async def upload(payload):
            uploaded["data"] = b"".join([chunk async for chunk in payload["stream"]])
            uploaded["key"] = payload["idempotency_key"]
            return {"id": "remote-file"}

        manager = AttachmentTransferManager(download=download, upload=upload)
        result = await manager.transfer_many(
            [{"id": "file-1", "filename": "notes.txt", "content_type": "text/plain", "size": 8}],
            {"event": {"event_id": "evt-1"}, "target": {"server_id": "srv-1", "resource_id": "chan-1"}},
        )
        self.assertEqual(uploaded["data"], b"portable")
        self.assertTrue(uploaded["key"])
        self.assertEqual(result[0]["attachment"]["id"], "remote-file")
        self.assertEqual(len(result[0]["sha256"]), 64)

    async def test_rejects_unsafe_names_oversize_and_unconsumed_stream(self):
        async def download(attachment, context):
            return b"0123456789"

        async def upload(payload):
            async for _ in payload["stream"]:
                pass
            return {"id": "remote"}

        manager = AttachmentTransferManager(
            download=download, upload=upload, max_file_size_bytes=8, max_total_bytes=16
        )
        with self.assertRaises(AttachmentTransferError):
            await manager.transfer_many([{"filename": "../private"}])
        with self.assertRaises(AttachmentTransferError):
            await manager.transfer_many([{"filename": "big.bin"}])

        lazy = AttachmentTransferManager(
            download=lambda attachment, context: b"small",
            upload=lambda payload: {"id": "never-consumed"},
        )
        with self.assertRaisesRegex(AttachmentTransferError, "consuming the full stream"):
            await lazy.transfer_many([{"filename": "small.txt"}])

    async def test_universal_bridge_connects_platform_connectors_and_moves_attachments(self):
        received = {}
        connected = {"target": False}

        class Source:
            async def connect(self, *, on_event):
                self.on_event = on_event

            async def disconnect(self):
                pass

            async def download_attachment(self, attachment, context):
                return b"image-data"

        class Target:
            async def connect(self):
                connected["target"] = True

            async def disconnect(self):
                pass

            async def resolve_target(self, source_ref, event):
                return {"platform": "telegram", "server_id": "t1", "resource_type": "channel", "resource_id": "c1"}

            async def translate(self, event, target_ref):
                return {"payload": {"text": "hello"}, "attachments": [{"id": "f1", "filename": "photo.bin", "size": 10}]}

            async def upload_attachment(self, payload):
                raw = b"".join([chunk async for chunk in payload["stream"]])
                return {"id": "target-file", "size": len(raw)}

            async def deliver(self, context):
                received.update(context["translation"])
                return {"id": "message-1"}

        source, target = Source(), Target()
        bridge = create_universal_bridge(
            source=source, target=target, source_platform="matrix", target_platform="telegram",
            config={"attachments": {"enabled": True}},
        )
        await bridge["connect"]()
        self.assertTrue(connected["target"])
        event = create_envelope(
            event_type="message.created",
            source={"platform": "matrix", "server_id": "m1", "resource_type": "message", "resource_id": "e1"},
            payload={"text": "hello"},
        )
        await source.on_event(event)
        self.assertEqual(received["attachments"][0]["id"], "target-file")
        self.assertEqual(received["attachment_transfer"]["total_bytes"], 10)
        self.assertEqual(bridge["diagnostics"]()["files"]["stats"]["transferred"], 1)
        await bridge["close"]()


class ScaffoldTests(unittest.TestCase):
    def test_creates_separate_config_and_entry_file_without_overwrite(self):
        with tempfile.TemporaryDirectory() as folder:
            result = install_bridge_scaffold(folder, source_platform="matrix", target_platform="telegram")
            self.assertEqual(len(result["created"]), 2)
            config = json.loads((Path(folder) / "bixie-bridge.config.json").read_text(encoding="utf-8"))
            self.assertEqual(config["source"]["platform"], "matrix")
            self.assertIn("create_universal_bridge", (Path(folder) / "bixie-bridge.py").read_text(encoding="utf-8"))
            second = install_bridge_scaffold(folder)
            self.assertEqual(second["created"], [])
            self.assertEqual(len(second["skipped"]), 2)


if __name__ == "__main__":
    unittest.main()
