// Typed stand-in for DbService.query in unit tests, so `query.mock.calls[i]`
// is `[sql, values]` instead of `any`.
export type QueryMock = jest.Mock<
  Promise<{ rows: unknown[]; rowCount?: number }>,
  [string, unknown[]]
>;
