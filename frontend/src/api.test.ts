import { fetchCalls } from "./api";

afterEach(() => vi.unstubAllGlobals());

const okFetch = () => vi.fn().mockResolvedValue(new Response(JSON.stringify({ calls: [] }), { status: 200 }));

test("fetchCalls asks for 10 calls by default and returns the json", async () => {
  const fetchMock = okFetch();
  vi.stubGlobal("fetch", fetchMock);
  expect(await fetchCalls()).toEqual({ calls: [] });
  expect(fetchMock.mock.calls[0][0]).toMatch(/\/calls\?limit=10$/);
});

