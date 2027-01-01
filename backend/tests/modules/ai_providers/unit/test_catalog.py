"""The model catalogues the app offers on the server's key."""

import pytest
from pydantic import ValidationError

from app.core.config import settings
from app.modules.ai_providers import catalog, public
from app.modules.capture.schema import AISettingsUpdate


def test_ids_are_unique_and_kinds_known() -> None:
    models = catalog.NEBIUS + catalog.OPENROUTER
    ids = [m.id for m in models]
    assert len(ids) == len(set(ids))
    assert all(m.kind in ("text", "vision") for m in models)
    assert all(0 < m.usd_in <= m.usd_out for m in models)


def test_server_defaults_are_offered_and_fit_their_purpose() -> None:
    text = catalog.find(settings.NEBIUS_MODEL)
    photo = catalog.find(settings.NEBIUS_VISION_MODEL)
    assert text is not None
    assert photo is not None and photo.kind == "vision"


def test_settings_accept_only_an_offered_model() -> None:
    assert AISettingsUpdate(model="zai-org/GLM-5.3").model == "zai-org/GLM-5.3"
    assert AISettingsUpdate(model=None).model is None  # back to the default
    with pytest.raises(ValidationError) as err:
        AISettingsUpdate(model="someone/else-model")
    assert "someone/else-model" not in str(err.value.errors()[0]["msg"])


def test_openrouter_defaults_and_saved_picks(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "AI_SERVER_FALLBACK", True)
    monkeypatch.setattr(settings, "OPENROUTER_API_KEY", "openrouter-test")
    monkeypatch.setattr(settings, "NEBIUS_API_KEY", "other-test")
    assert settings.DEFAULT_LLM_PROVIDER == "openrouter"
    assert public.server_default_summary() == {
        "provider": "openrouter",
        "model": settings.OPENROUTER_MODEL,
        "vision_model": settings.OPENROUTER_VISION_MODEL,
    }
    for purpose in ("chat", "capture", "advisor"):
        chat = public._server_default(purpose, settings.NEBIUS_MODEL)
        assert chat and chat.model == settings.OPENROUTER_MODEL
        assert chat.api_key.get_secret_value() == "openrouter-test"
        assert chat.base_url == settings.OPENROUTER_BASE_URL
        assert public.speed_options(chat)["extra_body"] == {
            "reasoning": {"enabled": False}
        }
        assert public.thinking_options(chat)["extra_body"] == {
            "reasoning": {"enabled": True}
        }
    light = settings.fern_light_models["chat"]
    assert catalog.find(light, "openrouter")
    assert AISettingsUpdate(model=light).model == light
    picked = public._server_default("chat", light)
    assert picked and picked.model == light
    photo = public._server_default("vision", light)
    assert (
        photo
        and photo.supports_vision
        and photo.model == settings.OPENROUTER_VISION_MODEL
    )
    for model in settings.OPENROUTER_VISION_READERS.split(","):
        reader = public._server_default("vision", model)
        assert reader and reader.model == model
    embedding = public._server_default("embedding", light)
    assert embedding and embedding.model == settings.OPENROUTER_EMBEDDING_MODEL
    assert embedding.provider == "openrouter"
    monkeypatch.setattr(settings, "OPENROUTER_API_KEY", None)
    assert public.server_default_summary() is None
    assert public._server_default("embedding") is None
