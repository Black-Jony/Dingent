from typing import Any, cast

import pytest
from pydantic import ValidationError
from pytest_mock import MockerFixture

from dingent.server.api.routers.frontend.ewas import ProbeProfileRequest, probe_profile


@pytest.mark.asyncio
async def test_profile_sources(mocker: MockerFixture) -> None:
    session = mocker.patch("dingent.server.api.routers.frontend.ewas.aiohttp.ClientSession")
    get = mocker.MagicMock()
    session.return_value.__aenter__.return_value.get = get
    response = get.return_value.__aenter__.return_value
    response.raise_for_status = mocker.Mock()
    probe = "cg05575921"
    response.json = mocker.AsyncMock(return_value={"content": [{"probeId": probe, "age": 0.01}]})
    workspace = cast(Any, None)
    result = await probe_profile(ProbeProfileRequest(probe=probe, kind="baseline"), workspace)
    assert get.call_args.args[0].endswith("/probe_450k_list")
    assert get.call_args.kwargs["params"]["probeId"] == probe
    assert result["data"]["age"] == 0.01
    response.json.return_value = '{"tissue":["tissue"],"beta":["cg05575921"]}'
    result = await probe_profile(ProbeProfileRequest(probe=probe, kind="disease", code="d2"), workspace)
    assert get.call_args.kwargs["params"] == {"id": probe, "disease": "disease_d2"}
    assert result["data"]["beta"] == [probe]
    response.json.return_value = 0
    assert await probe_profile(ProbeProfileRequest(probe=probe, kind="survival"), workspace) == {"data": None}
    assert get.call_args.kwargs["params"]["disease"] == "survival_c1"
    assert await probe_profile(ProbeProfileRequest(probe=probe, kind="survival", code="d1"), workspace) == {"data": None}
    assert get.call_count == 3


@pytest.mark.parametrize(("probe", "code"), [("bad", "c1"), ("cg05575921", "c40"), ("cg05575921", "d29")])
def test_profile_input(probe: str, code: str) -> None:
    with pytest.raises(ValidationError):
        ProbeProfileRequest(probe=probe, kind="disease", code=code)
