"""The Expo request body: the app's own sound and the reminders channel."""

from typing import Any

from app.shared.push import PushMessage, expo_message


def test_message_plays_the_unfurl_sound_on_the_reminders_channel() -> None:
    body = expo_message(PushMessage(token="ExponentPushToken[x]", title="T", body="B"))
    assert body["sound"] == "unfurl.wav"
    assert body["channelId"] == "reminders"
    assert "collapseId" not in body


def test_thread_sets_the_collapse_key() -> None:
    body = expo_message(
        PushMessage(token="ExponentPushToken[x]", title="T", body="B", thread="c1")
    )
    assert (body["threadId"], body["collapseId"]) == ("c1", "c1")


def test_a_push_from_fern_names_the_sender_and_may_be_edited_on_the_phone() -> None:
    """The iOS notification service extension adds Fern's picture: it needs
    ``mutableContent`` and finds the sender's name in ``data.fern``."""
    body = expo_message(
        PushMessage(
            token="ExponentPushToken[x]",
            title="Fern",
            body="B",
            data={"href": "/today"},
            fern="Fern",
        )
    )
    assert body["mutableContent"] is True
    assert body["data"] == {"href": "/today", "fern": "Fern"}


def test_other_pushes_are_left_as_they_are() -> None:
    body = expo_message(
        PushMessage(token="ExponentPushToken[x]", title="T", body="B", data={"a": 1})
    )
    assert "mutableContent" not in body
    assert body["data"] == {"a": 1}


def test_a_refused_mixed_batch_is_sent_one_by_one(monkeypatch: Any) -> None:
    """Expo refuses a batch mixing two Expo projects' tokens (400): each push
    then goes on its own, so the good token still gets its push."""
    import httpx

    from app.shared import push

    sent: list[list[dict[str, Any]]] = []

    def fake_post(url: str, json: list[dict[str, Any]], **_: Any) -> httpx.Response:
        sent.append(json)
        req = httpx.Request("POST", url)
        if len(json) > 1:
            return httpx.Response(
                400,
                json={"errors": [{"code": "PUSH_TOO_MANY_EXPERIENCE_IDS"}]},
                request=req,
            )
        return httpx.Response(
            200, json={"data": [{"status": "ok", "id": "t"}]}, request=req
        )

    monkeypatch.setattr(push.httpx, "post", fake_post)
    msgs = [
        push.PushMessage(token=t, title="Fern replied", body="hi") for t in ("a", "b")
    ]
    tickets = push._expo_sender(msgs)
    assert [t.token for t in tickets] == ["a", "b"]
    assert all(t.ok for t in tickets)
    assert [len(b) for b in sent] == [2, 1, 1]
