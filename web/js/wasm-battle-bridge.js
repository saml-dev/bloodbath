/**
 * Zero-copy WebAssembly loader and memory bridge for POLIS 3D (Blood Wasm32 v4 ABI).
 *
 * Blood slice arguments cross the Wasm C ABI as `(ptr: i32, elementCount: i32)`,
 * whereas `blood_alloc(byteSize, align)` and `blood_free(ptr, byteSize)` operate in bytes.
 */

export const GRID_W = 64;
export const GRID_H = 64;
export const GRID_CELLS = GRID_W * GRID_H;
export const CELL_STRIDE = 4;
export const GRID_LEN = GRID_CELLS * CELL_STRIDE;

export const NUM_AGENTS = 10000;
export const AGENT_STRIDE = 8;
export const AGENTS_LEN = NUM_AGENTS * AGENT_STRIDE;

export const META_LEN = 512;

const BYTES_PER_ELEMENT = 4;
const ALLOC_ALIGN = 16;

const META_BYTES = META_LEN * BYTES_PER_ELEMENT;
const GRID_BYTES = GRID_LEN * BYTES_PER_ELEMENT;
const AGENTS_BYTES = AGENTS_LEN * BYTES_PER_ELEMENT;
const RAW_BYTES_LEN = META_BYTES + GRID_BYTES + AGENTS_BYTES;

/**
 * High-resolution monotonic clock in milliseconds.
 * @returns {number}
 */
function nowMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

/**
 * Load and instantiate the POLIS 3D Blood Wasm module and return a zero-copy controller.
 *
 * @param {string} [url='./civ.wasm'] URL of the compiled `civ.wasm` binary.
 * @returns {Promise<{
 *   init(seed: number): number,
 *   step(): number,
 *   power(powerId: number, kingdomArg: number, gx: number, gy: number): number,
 *   restoreRaw(arrayBuffer: ArrayBuffer | ArrayBufferView): number,
 *   views(): { meta: Uint32Array, grid: Float32Array, agents: Float32Array },
 *   getStepMs(): number,
 *   getRawBytes(): ArrayBuffer,
 * }>}
 */
export async function loadBattleWasm(url = './civ.wasm') {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch battle Wasm module at "${url}" (HTTP ${response.status})`);
  }

  const wasmBytes = await response.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const exports = instance.exports;

  const requiredExports = [
    'memory',
    'blood_alloc',
    'blood_free',
    'civ_init',
    'civ_step',
    'civ_power',
  ];
  for (const name of requiredExports) {
    if (!(name in exports)) {
      throw new Error(`Battle Wasm module at "${url}" is missing required export "${name}"`);
    }
  }

  if (typeof exports.__wasm_call_ctors === 'function') {
    exports.__wasm_call_ctors();
  }

  /** @type {WebAssembly.Memory} */
  const memory = /** @type {WebAssembly.Memory} */ (exports.memory);
  const bloodAlloc = /** @type {(size: number, align: number) => number} */ (exports.blood_alloc);
  const civInit = /** @type {(...args: number[]) => number} */ (exports.civ_init);
  const civStep = /** @type {(...args: number[]) => number} */ (exports.civ_step);
  const civPower = /** @type {(...args: number[]) => number} */ (exports.civ_power);

  /**
   * Allocate a 16-byte aligned buffer in Wasm linear memory.
   * @param {number} byteSize
   * @returns {number} Unsigned 32-bit pointer.
   */
  function allocBytes(byteSize) {
    const ptr = bloodAlloc(byteSize, ALLOC_ALIGN) >>> 0;
    if (ptr === 0) {
      throw new Error(`blood_alloc(${byteSize}, ${ALLOC_ALIGN}) returned null pointer`);
    }
    return ptr;
  }

  const metaPtr = allocBytes(META_BYTES);
  const gridPtr = allocBytes(GRID_BYTES);
  const agentsPtr = allocBytes(AGENTS_BYTES);

  /** @type {ArrayBufferLike | null} */
  let cachedBuffer = null;
  /** @type {Uint32Array} */
  let metaView = new Uint32Array(0);
  /** @type {Float32Array} */
  let gridView = new Float32Array(0);
  /** @type {Float32Array} */
  let agentsView = new Float32Array(0);

  let lastStepMs = 0;

  /**
   * Rebuild TypedArray views whenever `memory.buffer` detaches or grows.
   */
  function ensureViews() {
    const buf = memory.buffer;
    if (
      buf !== cachedBuffer ||
      metaView.buffer !== buf ||
      gridView.buffer !== buf ||
      agentsView.buffer !== buf
    ) {
      cachedBuffer = buf;
      metaView = new Uint32Array(buf, metaPtr, META_LEN);
      gridView = new Float32Array(buf, gridPtr, GRID_LEN);
      agentsView = new Float32Array(buf, agentsPtr, AGENTS_LEN);
    }
  }

  ensureViews();

  return {
    /**
     * Initialize the battle world with the given 32-bit seed.
     * @param {number} seed
     * @returns {number}
     */
    init(seed) {
      const s = Number.isFinite(seed) ? seed >>> 0 : 1;
      const result = civInit(
        metaPtr,
        META_LEN,
        gridPtr,
        GRID_LEN,
        agentsPtr,
        AGENTS_LEN,
        NUM_AGENTS,
        s
      );
      ensureViews();
      return result >>> 0;
    },

    /**
     * Advance the simulation by one tick and record its wall time in ms.
     * @returns {number} Current simulation tick.
     */
    step() {
      const t0 = nowMs();
      const result = civStep(
        metaPtr,
        META_LEN,
        gridPtr,
        GRID_LEN,
        agentsPtr,
        AGENTS_LEN
      );
      lastStepMs = Math.max(0, nowMs() - t0);
      ensureViews();
      return result >>> 0;
    },

    /**
     * Cast a divine/player power at grid coordinates `(gx, gy)`.
     * @param {number} powerId
     * @param {number} kingdomArg
     * @param {number} gx
     * @param {number} gy
     * @returns {number}
     */
    power(powerId, kingdomArg, gx, gy) {
      const pId = Number.isFinite(powerId) ? powerId >>> 0 : 0;
      const kArg = Number.isFinite(kingdomArg) ? kingdomArg >>> 0 : 0;
      const x = Number.isFinite(gx) ? Number(gx) : 0;
      const y = Number.isFinite(gy) ? Number(gy) : 0;
      const result = civPower(
        metaPtr,
        META_LEN,
        gridPtr,
        GRID_LEN,
        agentsPtr,
        AGENTS_LEN,
        pId,
        kArg,
        x,
        y
      );
      ensureViews();
      return result >>> 0;
    },

    /**
     * Restore raw simulation state bytes into Wasm linear memory.
     * @param {ArrayBuffer | ArrayBufferView} arrayBuffer
     * @returns {number} Restored simulation tick (`meta[0]`).
     */
    restoreRaw(arrayBuffer) {
      if (!arrayBuffer) {
        throw new TypeError('restoreRaw expects an ArrayBuffer or ArrayBufferView');
      }
      let src;
      if (arrayBuffer instanceof ArrayBuffer) {
        src = new Uint8Array(arrayBuffer);
      } else if (ArrayBuffer.isView(arrayBuffer)) {
        src = new Uint8Array(
          arrayBuffer.buffer,
          arrayBuffer.byteOffset,
          arrayBuffer.byteLength
        );
      } else {
        throw new TypeError('restoreRaw expects an ArrayBuffer or ArrayBufferView');
      }
      if (src.byteLength !== RAW_BYTES_LEN) {
        throw new RangeError(
          `restoreRaw byteLength mismatch: expected ${RAW_BYTES_LEN}, got ${src.byteLength}`
        );
      }

      ensureViews();
      const dstMeta = new Uint8Array(memory.buffer, metaPtr, META_BYTES);
      const dstGrid = new Uint8Array(memory.buffer, gridPtr, GRID_BYTES);
      const dstAgents = new Uint8Array(memory.buffer, agentsPtr, AGENTS_BYTES);

      dstMeta.set(src.subarray(0, META_BYTES));
      dstGrid.set(src.subarray(META_BYTES, META_BYTES + GRID_BYTES));
      dstAgents.set(src.subarray(META_BYTES + GRID_BYTES, RAW_BYTES_LEN));

      ensureViews();
      return metaView[0] >>> 0;
    },

    /**
     * Return zero-copy TypedArray views directly into Wasm linear memory.
     * @returns {{ meta: Uint32Array, grid: Float32Array, agents: Float32Array }}
     */
    views() {
      ensureViews();
      return {
        meta: metaView,
        grid: gridView,
        agents: agentsView,
      };
    },

    /**
     * Duration of the most recent `step()` call in milliseconds.
     * @returns {number}
     */
    getStepMs() {
      return lastStepMs;
    },

    /**
     * Copy the raw `meta`, `grid`, and `agents` buffers into a contiguous ArrayBuffer.
     * @returns {ArrayBuffer}
     */
    getRawBytes() {
      ensureViews();
      const out = new ArrayBuffer(RAW_BYTES_LEN);
      const dst = new Uint8Array(out);
      dst.set(new Uint8Array(memory.buffer, metaPtr, META_BYTES), 0);
      dst.set(new Uint8Array(memory.buffer, gridPtr, GRID_BYTES), META_BYTES);
      dst.set(
        new Uint8Array(memory.buffer, agentsPtr, AGENTS_BYTES),
        META_BYTES + GRID_BYTES
      );
      return out;
    },
  };
}
