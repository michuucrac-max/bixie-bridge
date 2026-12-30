from __future__ import annotations
import asyncio
import unittest
import io
from bixie_bridge import (DiscordClient, KeyedTaskQueue, create_diagnostic_report,
    server_lifecycle_event, member_lifecycle_event, reaction_lifecycle_event, evaluate_permissions)

class QueueTests(unittest.IsolatedAsyncioTestCase):
    async def test_server_isolation_priority_and_bounds(self):
        queue = KeyedTaskQueue(max_pending_per_key=3)
        order = []; started = asyncio.Event(); release = asyncio.Event()
        async def first():
            order.append("start"); started.set(); await release.wait(); order.append("end")
        running = asyncio.create_task(queue.run("a", first))
        await started.wait()
        low = asyncio.create_task(queue.run("a", lambda: order.append("low")))
        high = asyncio.create_task(queue.run("a", lambda: order.append("high"), priority=5))
        await queue.run("b", lambda: order.append("b"))
        release.set(); await asyncio.gather(running, low, high)
        self.assertEqual(order, ["start", "b", "end", "high", "low"])
        self.assertEqual(queue.snapshot()["total_pending"], 0)

    async def test_queue_rejects_when_full_and_closed(self):
        queue = KeyedTaskQueue(max_pending_per_key=1)
        started = asyncio.Event(); release = asyncio.Event()
        async def first(): started.set(); await release.wait()
        running = asyncio.create_task(queue.run("a", first))
        await started.wait()
        queued = asyncio.create_task(queue.run("a", lambda: None))
        await asyncio.sleep(0)
        with self.assertRaisesRegex(RuntimeError, "queue is full"):
            await queue.run("a", lambda: None)
        queue.close()
        with self.assertRaisesRegex(RuntimeError, "closed"): await queued
        release.set(); await running

class DiagnosticsTests(unittest.TestCase):
    def test_report_excludes_credentials(self):
        report = create_diagnostic_report(platform="matador", connected=True,
            servers=[{"id": "s1", "name": "Community"}], channels=[{"id": "c1"}])
        self.assertEqual(report["connection"]["status"], "connected")
        self.assertEqual(report["servers"]["count"], 1)
        self.assertFalse(report["security"]["credentials_included"])
        self.assertNotIn("token", str(report).lower())

    def test_lifecycle_events_and_permissions(self):
        self.assertEqual(server_lifecycle_event("discord", "server.updated", {"id": "s1"})["source"]["resource_type"], "server")
        self.assertEqual(member_lifecycle_event("matador", "member.joined", {"id": "u1"}, "s1")["source"]["resource_id"], "u1")
        reaction = reaction_lifecycle_event("discord", "reaction.added",
            {"message_id": "m1", "user_id": "u1", "emoji": {"name": "wave"}}, "s1")
        self.assertEqual(reaction["payload"]["message_id"], "m1")
        denied = evaluate_permissions("discord", str(1 << 3), str(1 << 28))
        self.assertFalse(denied["allowed"])
        self.assertEqual(denied["missing"]["granted"], ["MANAGE_ROLES"])


class CompatibilityLifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def test_native_lifecycle_events_are_forwarded_with_explicit_bridge_names(self):
        client = DiscordClient(log_stream=io.StringIO())
        received: list[tuple[str, str]] = []
        client.add_listener(lambda item: received.append(("channel", item.id)), "on_bridge_channel_update")
        client.add_listener(lambda item: received.append(("role", item.id)), "on_bridge_role_update")
        client.add_listener(lambda item: received.append(("member", item.id)), "on_bridge_member_update")
        client.add_listener(lambda item: received.append(("reaction", item.id)), "on_bridge_reaction_add")
        await client._native_channel_update({"id": "c1", "name": "updates"})
        await client._native_role_update({"id": "r1", "name": "Helpers"})
        await client._native_member_update({"id": "u1", "username": "User"})
        await client._native_reaction_add({"id": "rx1", "message_id": "m1"})
        self.assertEqual(received, [
            ("channel", "c1"), ("role", "r1"), ("member", "u1"), ("reaction", "rx1")
        ])



class BridgeAdapterQueueTests(unittest.IsolatedAsyncioTestCase):
    async def test_adapter_serializes_delivery_per_target_server_and_tracks_diagnostics(self):
        active = 0
        max_active = 0

        async def resolve_target(source, event):
            return {"platform": "matador", "server_id": "target-server",
                    "resource_type": "server", "resource_id": "target-server"}

        async def deliver(context):
            nonlocal active, max_active
            active += 1
            max_active = max(max_active, active)
            await asyncio.sleep(0.008)
            active -= 1
            return {"accepted": True}

        bridge_module = __import__("bixie_bridge")
        adapter = bridge_module.BridgeAdapter(
            source_platform="discord", target_platform="matador",
            resolve_target=resolve_target,
            translate=lambda event, target: {"payload": event["payload"]},
            deliver=deliver,
        )
        events = [
            server_lifecycle_event("discord", "server.updated", {"id": "source-a"}),
            server_lifecycle_event("discord", "server.updated", {"id": "source-b"}),
        ]
        results = await asyncio.gather(*(adapter.handle(event) for event in events))
        self.assertEqual([item["status"] for item in results], ["delivered", "delivered"])
        self.assertEqual(max_active, 1)
        self.assertEqual(adapter.diagnostics()["counters"]["delivered"], 2)
        self.assertEqual(adapter.diagnostics()["queue"]["total_pending"], 0)


if __name__ == "__main__": unittest.main()
