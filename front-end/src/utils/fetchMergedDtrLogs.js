/**
 * PAGING /dtrlogs/merged WITHOUT WAITING FOR EACH PAGE IN TURN
 * ============================================================
 * Generate DTR needs every log in the cut-off, so it pages the endpoint until
 * the pages run out. That loop used to be strictly serial — page 2 was not
 * requested until page 1 had come back — and the pages are not cheap: each one
 * re-runs the same `countDocuments` over the same filter and re-sorts the same
 * matched set before slicing its slice out of it.
 *
 * Measured against a one-month cut-off (August 1-31: 3,113 logs, 291 employees,
 * 7 pages of 500):
 *
 *   serial, 500/page     ~21.7 s   (2.0-3.7 s per page, added end to end)
 *   parallel, 500/page    ~2.9 s
 *   parallel, 1000/page   ~4.9 s
 *
 * That 20-30 second wait was the pages queueing behind one another, not the
 * database struggling. The first page is still fetched on its own because its
 * `total` is what says how many pages there are; once that is known the rest go
 * out together and the wall time collapses to roughly the slowest page.
 *
 * The page size stays at 500. Larger pages mean fewer requests but more work
 * inside each one, and the measurement above shows the smaller page parallelises
 * better — 1000/page is slower despite making half as many calls.
 */

const PAGE_LIMIT = 500;
// Enough to overlap the whole cut-off in one wave without opening an unbounded
// number of sockets when someone selects a very large record.
const MAX_CONCURRENT = 6;
// Unchanged from the serial loop it replaces: a guard against a `total` that
// disagrees with what the endpoint actually returns.
const MAX_PAGES = 100;

/** Runs `task` over `items`, at most `size` at a time, preserving order. */
async function mapWithConcurrency(items, size, task) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Fetches every page of `/dtrlogs/merged` for `baseParams`.
 *
 * @param {import("axios").AxiosInstance} axiosInstance
 * @param {object} baseParams              query params minus `page`/`limit`
 * @param {(loaded:number,total:number)=>void} [onProgress]
 * @returns {Promise<{allLogs: object[], total: number}>}
 */
export async function fetchAllMergedLogs(axiosInstance, baseParams, onProgress) {
  const getPage = async (page) => {
    const res = await axiosInstance.get("/dtrlogs/merged", {
      params: { ...baseParams, page, limit: PAGE_LIMIT },
    });
    const payload = Array.isArray(res.data) ? res.data : res.data?.data;
    return {
      batch: Array.isArray(payload) ? payload : [],
      total: res.data?.total || 0,
    };
  };

  const first = await getPage(1);
  let loaded = first.batch.length;
  onProgress?.(loaded, first.total || loaded);

  // Everything fitted in one page, or the endpoint reported no total to plan
  // with — either way there is nothing further to request.
  if (first.batch.length < PAGE_LIMIT) {
    return { allLogs: first.batch, total: first.total || first.batch.length };
  }

  // `total` is what makes the remaining pages knowable up front. Without it we
  // cannot plan, so fall back to the original one-at-a-time walk.
  if (!first.total) {
    const allLogs = [...first.batch];
    for (let page = 2; page <= MAX_PAGES; page += 1) {
      const { batch } = await getPage(page);
      allLogs.push(...batch);
      loaded += batch.length;
      onProgress?.(loaded, loaded);
      if (batch.length < PAGE_LIMIT) break;
    }
    return { allLogs, total: allLogs.length };
  }

  const pageCount = Math.min(Math.ceil(first.total / PAGE_LIMIT), MAX_PAGES);
  const rest = [];
  for (let page = 2; page <= pageCount; page += 1) rest.push(page);

  const batches = await mapWithConcurrency(rest, MAX_CONCURRENT, async (page) => {
    const { batch } = await getPage(page);
    // Pages land out of order, so progress counts arrivals rather than position.
    loaded += batch.length;
    onProgress?.(loaded, first.total);
    return batch;
  });

  // Re-assembled in page order, so the caller sees the same sequence the serial
  // loop produced.
  const allLogs = first.batch.concat(...batches);
  return { allLogs, total: first.total };
}

export default fetchAllMergedLogs;
