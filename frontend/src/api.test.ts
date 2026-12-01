import { fetchCalls } from "./api";

afterEach(() => vi.unstubAllGlobals());

const okFetch = () => vi.fn().mockResolvedValue(new Response(JSON.stringify({ calls: [] }), { status: 200 }));

test("fetchCalls asks for 10 calls by default and returns the json", async () => {
  const fetchMock = okFetch();
  vi.stubGlobal("fetch", fetchMock);
  expect(await fetchCalls()).toEqual({ calls: [] });
  expect(fetchMock.mock.calls[0][0]).toMatch(/\/calls\?limit=10$/);
});
test("fetchCalls sends the call type and missed-steps filters", async () => {
  const fetchMock = okFetch();
  vi.stubGlobal("fetch", fetchMock);
  await fetchCalls({ callType: "pay_bill", hasMissed: true, limit: 5 });
  expect(fetchMock.mock.calls[0][0]).toMatch(/\/calls\?limit=5&call_type=pay_bill&has_missed=true$/);
});

test("fetchCalls rejects when the api answers with an error", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 500 })));
  await expect(fetchCalls()).rejects.toThrow("GET /calls failed (500)");
});
