(function (root) {
    'use strict';
    const CACHE = 'moodush.v3.sent_fingerprints',
        DAY = 86400000,
        MAX = 240 * 1024;
    const bytes = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
    const error = (status) => Object.assign(new Error('LMS request failed'), { status });
    function chunks(batch) {
        const groups = [];
        let part = [],
            size = bytes({ ...batch, items: [] });
        const overhead = size;
        for (const item of batch.items) {
            const length = bytes(item);
            if (overhead + length > MAX) throw error(413);
            if (part.length === 50 || size + length + Number(!!part.length) > MAX) {
                groups.push(part);
                part = [];
                size = overhead;
            }
            size += length + Number(!!part.length);
            part.push(item);
        }
        if (part.length) groups.push(part);
        return groups;
    }
    function delay(ms, signal) {
        return new Promise((resolve, reject) => {
            const cancel = () => {
                clearTimeout(timer);
                reject(signal.reason);
            };
            const timer = setTimeout(() => {
                signal.removeEventListener('abort', cancel);
                resolve();
            }, ms);
            signal.addEventListener('abort', cancel, { once: true });
        });
    }
    function createClient(deps = {}) {
        const storage = deps.storage || root.chrome?.storage.local;
        const connect = deps.connect || (() => root.chrome.runtime.connect({ name: 'moodush.lms.v3' }));
        let port,
            seq = 0,
            stopped = 0,
            tail = Promise.resolve();
        const life = new AbortController();
        const sent = new Map();
        function rpc(op, payload, signal) {
            signal.throwIfAborted();
            return new Promise((resolve, reject) => {
                const channel = (port ||= connect());
                const id = ++seq;
                function done() {
                    channel.onMessage.removeListener(receive);
                    channel.onDisconnect.removeListener(disconnected);
                    signal.removeEventListener('abort', cancel);
                    clearTimeout(timer);
                }
                function disconnected() {
                    done();
                    port = null;
                    reject(error(0));
                }
                function receive(msg) {
                    if (msg.id === id) {
                        done();
                        resolve(msg);
                    }
                }
                function cancel() {
                    done();
                    try {
                        channel.postMessage({ id, cancel: true });
                    } catch {}
                    reject(signal.reason || error(408));
                }
                const timer = setTimeout(cancel, 18000);
                channel.onMessage.addListener(receive);
                channel.onDisconnect.addListener(disconnected);
                signal.addEventListener('abort', cancel, { once: true });
                try {
                    channel.postMessage({ id, op, payload });
                } catch {
                    disconnected();
                }
            });
        }
        async function request(op, payload, signal) {
            let reconnect = true;
            for (let retry = 0; ;) {
                let response;
                try {
                    response = await rpc(op, payload, signal);
                } catch (e) {
                    if (!signal.aborted && reconnect && e.status === 0) {
                        reconnect = false;
                        continue;
                    }
                    throw e;
                }
                if (response.ok) return response.data;
                const { status } = response;
                if (status === 401 || status === 403) {
                    stopped = status;
                    port?.disconnect();
                    port = null;
                    deps.onAuthError?.(status);
                }
                if ((status !== 429 && status !== 503) || retry >= 2)
                    throw Object.assign(error(status), response);
                const wait = Math.max(response.retryAfterMs || 0, 500 * 2 ** retry++) + Math.random() * 250;
                if (wait > 2147483647) throw error(status);
                await (deps.sleep || delay)(wait, signal);
            }
        }
        async function run(op, payload, signal) {
            signal.throwIfAborted();
            if (stopped) throw error(stopped);
            if (op === 'rules') return request(op, payload, signal);
            const disk = (await storage?.get(CACHE).catch(() => null))?.[CACHE];
            if (Array.isArray(disk))
                for (const pair of disk.slice(-2000)) {
                    if (!Array.isArray(pair)) continue;
                    const [k, t] = pair;
                    if (typeof k === 'string' && Number.isFinite(t) && t <= Date.now()) sent.set(k, t);
                }
            for (const [k, t] of sent) if (!(t > Date.now() - DAY)) sent.delete(k);
            const keys = new Map(),
                unique = new Set(),
                items = [];
            for (const { attemptFingerprint, ...dto } of payload.items) {
                const identity = dto.eventId || attemptFingerprint;
                if (!identity) throw error(400);
                const key = op + ':' + identity;
                if (sent.has(key) || unique.has(key)) continue;
                keys.set(dto, key);
                unique.add(key);
                items.push(dto);
            }
            const results = [];
            async function send(part) {
                let data;
                try {
                    data = await request(op, { ...payload, items: part }, signal);
                } catch (e) {
                    if (e.status !== 413 || part.length === 1) throw e;
                    const mid = Math.floor(part.length / 2);
                    await send(part.slice(0, mid));
                    await send(part.slice(mid));
                    return;
                }
                if (
                    !Array.isArray(data?.results) ||
                    data.results.length !== part.length ||
                    data.results.some((r, i) => r.ref !== part[i].ref)
                )
                    throw error(502);
                data.results.forEach((result, i) => {
                    if (
                        [
                            'accepted',
                            'duplicate',
                            'aggregated',
                            'ignored',
                            'hit',
                            'miss',
                            'ambiguous',
                        ].includes(result.status)
                    )
                        sent.set(keys.get(part[i]), Date.now());
                    results.push(result);
                });
                while (sent.size > 2000) sent.delete(sent.keys().next().value);
                await storage?.set({ [CACHE]: [...sent] }).catch(() => {});
            }
            for (const part of chunks({ ...payload, items })) await send(part);
            return results;
        }
        return {
            send(op, payload, { signal } = {}) {
                const active = signal ? AbortSignal.any([signal, life.signal]) : life.signal;
                if (active.aborted) return Promise.reject(active.reason);
                const call = tail.then(() => run(op, payload, active));
                tail = call.catch(() => {});
                // A queued call must also settle immediately if its caller navigates away.
                return new Promise((resolve, reject) => {
                    const cancel = () => reject(active.reason);
                    active.addEventListener('abort', cancel, { once: true });
                    call.then(resolve, reject).finally(() => active.removeEventListener('abort', cancel));
                });
            },
            dispose() {
                life.abort();
                port?.disconnect();
                port = null;
            },
        };
    }
    const api = { createClient, chunks };
    if (typeof module !== 'undefined') module.exports = api;
    else root.MoodushLmsV3Client = api;
})(globalThis);
