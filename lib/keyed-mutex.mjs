/**
 * 按资源 key 串行化的轻量互斥队列。
 *
 * 为什么需要：Host 的读-改-写一旦跨 await（例如 retry 先读到 failed，再 await controller.prompt，
 * 之后才写 accepted），并发请求或重复点击会让两个调用都基于旧状态继续，导致重复发送/后写覆盖。
 * 这里不引入全局锁：不同 key 完全并行；同一 key 按调用顺序 FIFO 排队；任务抛错只释放自己的队列尾巴，
 * 不影响后续任务。长的模型生成发生在 prompt 受理之后，不在本队列的持锁范围内。
 */
export function createKeyedMutex() {
  const tails = new Map()

  /** 在 key 对应的临界区内执行 task；返回 task 的结果/异常。key 会规范化为字符串。 */
  function run(key, task) {
    if (typeof task !== 'function') return Promise.reject(new TypeError('keyed mutex task must be a function'))
    const normalized = String(key)
    const previous = tails.get(normalized) || Promise.resolve()
    let release
    const gate = new Promise((resolve) => { release = resolve })
    // 队列尾巴只等 gate：当前任务无论成功、失败还是同步抛错，finally 都会放行下一个。
    const tail = previous.catch(() => {}).then(() => gate)
    tails.set(normalized, tail)
    return previous.catch(() => {}).then(task).finally(() => {
      release()
      if (tails.get(normalized) === tail) tails.delete(normalized)
    })
  }

  function isBusy(key) { return tails.has(String(key)) }
  function size() { return tails.size }

  return { run, isBusy, size }
}
