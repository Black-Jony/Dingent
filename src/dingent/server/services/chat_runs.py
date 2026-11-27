"""Coordinate chat streams so a stopped or superseded run cannot keep producing replies."""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import aclosing, suppress
from dataclasses import dataclass
from typing import Any


@dataclass
class _Run:
    run_id: str
    task: asyncio.Task[None]
    stopped: bool = False
    on_stop: Callable[[], Awaitable[None]] | None = None
    cleanup_task: asyncio.Task[None] | None = None


class ChatRuns:
    def __init__(self) -> None:
        self._active: dict[str, _Run] = {}
        self._stopped: OrderedDict[tuple[str, str], None] = OrderedDict()
        self._lock = asyncio.Lock()

    async def _cancel(self, run: _Run, *, discard: bool = True) -> None:
        run.stopped = True
        run.task.cancel()
        with suppress(asyncio.CancelledError):
            await run.task
        if discard:
            if run.cleanup_task is None and run.on_stop:
                run.cleanup_task = asyncio.create_task(run.on_stop())
            if run.cleanup_task:
                await asyncio.shield(run.cleanup_task)

    async def stop(self, thread_id: str, run_id: str) -> None:
        async with self._lock:
            # Also covers a stop arriving while the workflow is still being prepared.
            self._stopped[thread_id, run_id] = None
            while len(self._stopped) > 1024:
                self._stopped.popitem(last=False)
            active = self._active.get(thread_id)
            if active and active.run_id == run_id:
                await self._cancel(active)

    async def stream(self, thread_id: str, run_id: str, events: AsyncGenerator[Any], on_stop: Callable[[], Awaitable[None]] | None = None) -> AsyncGenerator[Any]:
        queue: asyncio.Queue[Any] = asyncio.Queue(maxsize=64)
        finished = object()

        async def produce() -> None:
            try:
                async with aclosing(events):
                    async for event in events:
                        await queue.put(event)
            except Exception as error:
                await queue.put(error)
            finally:
                # A cancelled producer must never block on a full queue.
                task = asyncio.current_task()
                if task is not None and not task.cancelling():
                    await queue.put(finished)

        async with self._lock:
            if (thread_id, run_id) in self._stopped:
                await events.aclose()
                return
            previous = self._active.get(thread_id)
            if previous:
                await self._cancel(previous)
            active = _Run(run_id=run_id, task=asyncio.create_task(produce()), on_stop=on_stop)
            self._active[thread_id] = active

        completed = False
        try:
            while not active.stopped:
                # Wake when either an event arrives or cancellation finishes the producer.
                receive = asyncio.create_task(queue.get())
                try:
                    await asyncio.wait([receive, active.task], return_when=asyncio.FIRST_COMPLETED)
                    if active.stopped:
                        break
                    if not receive.done() and queue.empty():
                        break
                    event = await receive
                finally:
                    if not receive.done():
                        receive.cancel()
                    with suppress(asyncio.CancelledError):
                        await receive
                if event is finished:
                    completed = True
                    break
                if isinstance(event, Exception):
                    raise event
                yield event
        finally:
            try:
                await self._cancel(active, discard=not completed)
            finally:
                if self._active.get(thread_id) is active:
                    self._active.pop(thread_id, None)


chat_runs = ChatRuns()
