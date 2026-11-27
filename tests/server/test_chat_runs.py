import asyncio

import pytest

from dingent.server.services.chat_runs import ChatRuns


@pytest.mark.asyncio
async def test_stop_cancels_upstream_and_unblocks_stream_before_returning() -> None:
    runs = ChatRuns()
    started = asyncio.Event()
    closed = asyncio.Event()

    async def events():
        try:
            started.set()
            await asyncio.Event().wait()
            yield "late greeting"
        finally:
            closed.set()

    async def consume():
        return [event async for event in runs.stream("thread", "old", events())]

    consumer = asyncio.create_task(consume())
    await started.wait()
    await runs.stop("thread", "old")
    assert closed.is_set()
    assert await asyncio.wait_for(consumer, 1) == []


@pytest.mark.asyncio
async def test_new_run_waits_for_previous_cleanup_and_old_stop_does_not_cancel_it() -> None:
    runs = ChatRuns()
    old_closed = asyncio.Event()

    async def old_events():
        try:
            yield "old start"
            await asyncio.Event().wait()
        finally:
            old_closed.set()

    async def new_events():
        assert old_closed.is_set()
        yield "answer to new question"
        yield "new finished"

    old = runs.stream("thread", "old", old_events())
    assert await anext(old) == "old start"
    new = runs.stream("thread", "new", new_events())
    assert await anext(new) == "answer to new question"
    await runs.stop("thread", "old")
    assert [event async for event in new] == ["new finished"]
    assert [event async for event in old] == []


@pytest.mark.asyncio
async def test_stop_during_preparation_prevents_late_run_start() -> None:
    runs = ChatRuns()
    called = False

    async def events():
        nonlocal called
        called = True
        yield "should not start"

    await runs.stop("thread", "old")
    assert [event async for event in runs.stream("thread", "old", events())] == []
    assert not called
    assert [event async for event in runs.stream("other-thread", "old", events())] == ["should not start"]


@pytest.mark.asyncio
async def test_disconnect_closes_upstream_and_failures_are_propagated() -> None:
    runs = ChatRuns()
    closed = asyncio.Event()

    async def events():
        try:
            yield "partial"
            await asyncio.Event().wait()
        finally:
            closed.set()

    stream = runs.stream("thread", "run", events())
    assert await anext(stream) == "partial"
    await stream.aclose()
    assert closed.is_set()

    async def failed():
        raise ValueError("failure")
        yield  # pragma: no cover

    with pytest.raises(ValueError, match="failure"):
        _ = [event async for event in runs.stream("thread", "next", failed())]
