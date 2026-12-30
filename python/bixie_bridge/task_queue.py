"""Bounded per-server async queues with priority and optional pacing."""
from __future__ import annotations
import asyncio
import inspect
from typing import Any, Callable

class KeyedTaskQueue:
    """Priority queue per server; one task runs at a time per server."""
    def __init__(self, *, min_interval_seconds: float = 0, max_pending_per_key: int = 500,
                 max_pending_total: int = 10_000) -> None:
        if min_interval_seconds < 0 or max_pending_per_key < 1 or max_pending_total < 1:
            raise ValueError("Queue pacing must be non-negative and limits must be positive.")
        self.min_interval_seconds = float(min_interval_seconds)
        self.max_pending_per_key = int(max_pending_per_key)
        self.max_pending_total = int(max_pending_total)
        self._states: dict[str, dict[str, Any]] = {}
        self._sequence = self._queued = self._active = 0
        self._closed = False

    async def run(self, key: str, callback: Callable[[], Any], *, priority: float = 0) -> Any:
        server_key = str(key or "").strip()
        if not server_key: raise ValueError("A non-empty server queue key is required.")
        if not callable(callback): raise TypeError("callback must be callable.")
        if not isinstance(priority, (int, float)) or isinstance(priority, bool): raise TypeError("priority must be numeric.")
        if self._closed: raise RuntimeError("The task queue is closed.")
        state = self._states.get(server_key)
        if state is None:
            state = {"queue": asyncio.PriorityQueue(maxsize=self.max_pending_per_key), "worker": None, "last_started": 0.0}
            self._states[server_key] = state
        queue = state["queue"]
        if queue.full() or self._queued >= self.max_pending_total: raise RuntimeError("The Bixie Bridge task queue is full.")
        loop = asyncio.get_running_loop()
        future = loop.create_future()
        self._sequence += 1
        queue.put_nowait((-float(priority), self._sequence, callback, future))
        self._queued += 1
        if state["worker"] is None or state["worker"].done():
            state["worker"] = asyncio.create_task(self._work(server_key, state))
        return await future

    async def _work(self, key: str, state: dict[str, Any]) -> None:
        queue = state["queue"]
        loop = asyncio.get_running_loop()
        while not queue.empty():
            _priority, _sequence, callback, future = await queue.get()
            self._queued = max(0, self._queued - 1); self._active += 1
            try:
                if future.cancelled(): continue
                delay = self.min_interval_seconds - (loop.time() - state["last_started"])
                if delay > 0: await asyncio.sleep(delay)
                state["last_started"] = loop.time()
                result = callback()
                if inspect.isawaitable(result): result = await result
                if not future.done(): future.set_result(result)
            except asyncio.CancelledError:
                if not future.done(): future.cancel()
                raise
            except Exception as error:
                if not future.done(): future.set_exception(error)
            finally:
                self._active = max(0, self._active - 1); queue.task_done()
        if self._states.get(key) is state: self._states.pop(key, None)

    def snapshot(self) -> dict[str, Any]:
        servers = {key: {"running": bool(state["worker"] and not state["worker"].done()),
                         "queued": state["queue"].qsize()} for key, state in self._states.items()}
        return {"closed": self._closed, "active": self._active, "queued": self._queued,
                "total_pending": self._active + self._queued, "servers": servers}

    def close(self) -> None:
        """Reject new work and fail callbacks that have not started."""
        self._closed = True
        for state in self._states.values():
            queue = state["queue"]
            while not queue.empty():
                _priority, _sequence, _callback, future = queue.get_nowait()
                self._queued = max(0, self._queued - 1)
                if not future.done(): future.set_exception(RuntimeError("The task queue was closed before the task started."))
                queue.task_done()
