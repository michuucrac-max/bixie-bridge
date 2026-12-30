import asyncio

from bixie_bridge import (
    BridgeAdapter,
    KeyedTaskQueue,
    evaluate_permissions,
    server_lifecycle_event,
)


async def main() -> None:
    queue = KeyedTaskQueue(
        min_interval_seconds=0.05,
        max_pending_per_key=100,
        max_pending_total=1_000,
    )

    async def resolve_target(source, event):
        return {
            "platform": "matador",
            "server_id": "matador-server-id",
            "resource_type": "server",
            "resource_id": "matador-server-id",
        }

    async def translate(event, target):
        return {"payload": {"server": event["payload"]["server"]}, "warnings": []}

    async def deliver(context):
        # Replace with the host application's real Matador adapter call.
        print("Would deliver", context["event"]["event_type"], "to", context["target"]["server_id"])
        return {"accepted": True}

    bridge = BridgeAdapter(
        source_platform="discord",
        target_platform="matador",
        resolve_target=resolve_target,
        translate=translate,
        deliver=deliver,
        queue=queue,
    )

    event = server_lifecycle_event(
        "discord",
        "server.updated",
        {"id": "discord-server-id", "name": "Example community"},
    )
    print(await bridge.handle(event))
    print(bridge.diagnostics())

    # Pass bitfields already resolved by the native SDK, not raw role masks.
    permissions = evaluate_permissions("matador", "3", "1")
    print("Required permissions available:", permissions["allowed"])


if __name__ == "__main__":
    asyncio.run(main())
