from praenora_dashboard.runs.hub import QUEUE_BATCHES, EventHub


async def collect(sub) -> list:
    return [batch async for batch in sub]


async def test_end_of_run_delivers_pending_batches():
    hub = EventHub()
    sub = hub.subscribe("r1")
    hub.publish("r1", [{"kind": "tick", "tick": 0}])
    hub.publish("r1", [{"kind": "tick", "tick": 1}])
    hub.close_run("r1")
    assert await collect(sub) == [[{"kind": "tick", "tick": 0}], [{"kind": "tick", "tick": 1}]]
    assert not sub.overflowed


async def test_end_of_run_with_a_full_queue_asks_for_resync():
    hub = EventHub()
    sub = hub.subscribe("r1")
    for i in range(QUEUE_BATCHES):
        hub.publish("r1", [{"i": i}])
    hub.close_run("r1")
    await collect(sub)
    assert sub.overflowed


async def test_overflow_drops_backlog_and_ends():
    hub = EventHub()
    sub = hub.subscribe("r1")
    for i in range(QUEUE_BATCHES + 1):
        hub.publish("r1", [{"i": i}])
    assert sub.overflowed
    assert await collect(sub) == []
    hub.publish("r1", [{"i": "late"}])  # no longer subscribed
    assert sub.queue.empty()


async def test_a_subscriber_leaving_leaves_no_entry_for_the_run():
    hub = EventHub()
    hub.subscribe("r1").close()
    assert hub._subs == {}


async def test_closing_after_the_run_ended_leaves_no_entry_for_the_run():
    hub = EventHub()
    sub = hub.subscribe("r1")
    hub.close_run("r1")
    sub.close()  # as the stream endpoint does once the run's events are sent
    assert hub._subs == {}
