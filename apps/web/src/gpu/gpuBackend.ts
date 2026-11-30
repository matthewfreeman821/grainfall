import { STEPS_PER_TICK, type Brush } from '@grainfall/sim';
import type { SimBackend } from './backend';
import renderSource from './render.wgsl?raw';
import simSource from './sim.wgsl?raw';

const PARAM_BYTES = 32;
const SLOT_COUNT = 512;
const HASH_STAGING_BUFFERS = 4;

export interface GpuBackendOptions {
  width: number;
  height: number;
  seed: number;
  /** Provide a device for headless use; otherwise one is requested from the browser. */
  device?: GPUDevice;
  /** Create and render to a canvas. Disabled for headless parity tests. */
  withCanvas?: boolean;
}

export class GpuBackend implements SimBackend {
  readonly kind = 'webgpu' as const;
  tick = 0;

  private canvasElement: HTMLCanvasElement | null = null;
  private readonly stride: number;
  private readonly paramsBuffer: GPUBuffer;
  private readonly cellsBuffer: GPUBuffer;
  private readonly hashBuffer: GPUBuffer;
  private readonly computeGroup: GPUBindGroup;
  private readonly stepPipeline: GPUComputePipeline;
  private readonly brushPipeline: GPUComputePipeline;
  private readonly hashPipeline: GPUComputePipeline;
  private readonly hashStaging: GPUBuffer[] = [];
  private readonly hashStagingFree: GPUBuffer[] = [];
  private cellsStaging: GPUBuffer | null = null;
  private cellsReadInFlight = false;
  private readonly paramData = new ArrayBuffer(PARAM_BYTES);
  private readonly paramU32 = new Uint32Array(this.paramData);
  private readonly paramI32 = new Int32Array(this.paramData);
  private context: GPUCanvasContext | null = null;
  private renderPipeline: GPURenderPipeline | null = null;
  private renderGroup: GPUBindGroup | null = null;
  private viewBuffer: GPUBuffer | null = null;
  private readonly viewData = new ArrayBuffer(16);
  private ownsDevice = false;

  private constructor(
    private readonly device: GPUDevice,
    readonly width: number,
    readonly height: number,
    private seed: number,
  ) {
    this.stride = Math.max(PARAM_BYTES, device.limits.minUniformBufferOffsetAlignment);

    const cellCount = width * height;
    this.paramsBuffer = device.createBuffer({
      label: 'sim params',
      size: this.stride * SLOT_COUNT,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.cellsBuffer = device.createBuffer({
      label: 'cells',
      size: cellCount * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.hashBuffer = device.createBuffer({
      label: 'hash accumulator',
      size: 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    for (let i = 0; i < HASH_STAGING_BUFFERS; i++) {
      const staging = device.createBuffer({
        label: `hash staging ${i}`,
        size: 4,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      });
      this.hashStaging.push(staging);
      this.hashStagingFree.push(staging);
    }

    const layout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.COMPUTE,
          buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: PARAM_BYTES },
        },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    this.computeGroup = device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: this.paramsBuffer, size: PARAM_BYTES } },
        { binding: 1, resource: { buffer: this.cellsBuffer } },
        { binding: 2, resource: { buffer: this.hashBuffer } },
      ],
    });

    const module = device.createShaderModule({ label: 'sim', code: simSource });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const makePipeline = (entryPoint: string) =>
      device.createComputePipeline({ label: entryPoint, layout: pipelineLayout, compute: { module, entryPoint } });
    this.stepPipeline = makePipeline('stepBlocks');
    this.brushPipeline = makePipeline('paintBrush');
    this.hashPipeline = makePipeline('hashWorld');
  }

  static async create(options: GpuBackendOptions): Promise<GpuBackend> {
    let device = options.device;
    let ownsDevice = false;
    if (!device) {
      if (!('gpu' in navigator)) throw new Error('WebGPU is not available in this browser');
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) throw new Error('No WebGPU adapter found');
      device = await adapter.requestDevice();
      ownsDevice = true;
    }
    if (options.width * options.height > 64 * 1024 * 1024) throw new RangeError('world too large for 1D hash dispatch');

    const backend = new GpuBackend(device, options.width, options.height, options.seed >>> 0);
    backend.ownsDevice = ownsDevice;
    if (options.withCanvas) backend.attachCanvas();
    device.addEventListener?.('uncapturederror', (event) => console.error('WebGPU error', (event as GPUUncapturedErrorEvent).error));
    return backend;
  }

  get canvas(): HTMLCanvasElement | null {
    return this.canvasElement;
  }

  load(cells: Uint8Array, tick: number, seed: number): void {
    if (cells.length !== this.width * this.height) throw new RangeError('snapshot size mismatch');
    this.seed = seed >>> 0;
    this.device.queue.writeBuffer(this.cellsBuffer, 0, Uint32Array.from(cells));
    this.tick = tick;
  }

  advance(brushes: readonly Brush[]): void {
    const maxBrushesPerSubmit = SLOT_COUNT - STEPS_PER_TICK;
    let index = 0;
    do {
      const chunk = brushes.slice(index, index + maxBrushesPerSubmit);
      index += maxBrushesPerSubmit;
      this.submitChunk(chunk, index >= brushes.length);
    } while (index < brushes.length);
    this.tick += 1;
  }

  async hash(): Promise<number> {
    const staging = this.hashStagingFree.pop();
    if (!staging) throw new Error('too many hash readbacks in flight');

    this.writeParams(0, 0, null);
    const encoder = this.device.createCommandEncoder({ label: 'hash' });
    encoder.clearBuffer(this.hashBuffer);
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.hashPipeline);
    pass.setBindGroup(0, this.computeGroup, [0]);
    pass.dispatchWorkgroups(Math.ceil((this.width * this.height) / 64));
    pass.end();
    encoder.copyBufferToBuffer(this.hashBuffer, 0, staging, 0, 4);
    this.device.queue.submit([encoder.finish()]);

    try {
      await staging.mapAsync(GPUMapMode.READ);
      return new Uint32Array(staging.getMappedRange())[0]!;
    } finally {
      staging.unmap();
      this.hashStagingFree.push(staging);
    }
  }

  async readCells(): Promise<Uint8Array> {
    if (this.cellsReadInFlight) throw new Error('readCells is already in progress');
    this.cellsReadInFlight = true;
    const size = this.width * this.height * 4;
    const staging = (this.cellsStaging ??= this.device.createBuffer({
      label: 'cells staging',
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    }));
    try {
      const encoder = this.device.createCommandEncoder({ label: 'read cells' });
      encoder.copyBufferToBuffer(this.cellsBuffer, 0, staging, 0, size);
      this.device.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      return Uint8Array.from(new Uint32Array(staging.getMappedRange()));
    } finally {
      if (staging.mapState === 'mapped') staging.unmap();
      this.cellsReadInFlight = false;
    }
  }

  setPixelSize(width: number, height: number): void {
    if (!this.canvas) return;
    this.canvas.width = Math.max(1, Math.floor(width));
    this.canvas.height = Math.max(1, Math.floor(height));
  }

  render(): void {
    const { canvas, context, renderPipeline, renderGroup, viewBuffer } = this;
    if (!canvas || !context || !renderPipeline || !renderGroup || !viewBuffer) return;

    const view = new DataView(this.viewData);
    view.setUint32(0, this.width, true);
    view.setUint32(4, this.height, true);
    view.setFloat32(8, canvas.width, true);
    view.setFloat32(12, canvas.height, true);
    this.device.queue.writeBuffer(viewBuffer, 0, this.viewData);

    const encoder = this.device.createCommandEncoder({ label: 'render' });
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: context.getCurrentTexture().createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    pass.setPipeline(renderPipeline);
    pass.setBindGroup(0, renderGroup);
    pass.draw(3);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  destroy(): void {
    this.paramsBuffer.destroy();
    this.cellsBuffer.destroy();
    this.hashBuffer.destroy();
    this.viewBuffer?.destroy();
    for (const staging of this.hashStaging) staging.destroy();
    this.cellsStaging?.destroy();
    this.context?.unconfigure();
    if (this.ownsDevice) this.device.destroy();
  }

  private attachCanvas(): void {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('Could not create a WebGPU canvas context');
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device: this.device, format, alphaMode: 'opaque' });

    const module = this.device.createShaderModule({ label: 'render', code: renderSource });
    const layout = this.device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      ],
    });
    this.renderPipeline = this.device.createRenderPipeline({
      label: 'render',
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });
    this.viewBuffer = this.device.createBuffer({
      label: 'view',
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.renderGroup = this.device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: this.viewBuffer } },
        { binding: 1, resource: { buffer: this.cellsBuffer } },
      ],
    });
    this.context = context;
    this.canvasElement = canvas;
    canvas.width = this.width;
    canvas.height = this.height;
  }

  private writeParams(slot: number, step: number, brush: Brush | null): void {
    const u = this.paramU32;
    const i = this.paramI32;
    u[0] = this.width;
    u[1] = this.height;
    u[2] = this.seed;
    u[3] = step >>> 0;
    i[4] = brush?.x ?? 0;
    i[5] = brush?.y ?? 0;
    i[6] = brush?.radius ?? 0;
    u[7] = brush?.material ?? 0;
    this.device.queue.writeBuffer(this.paramsBuffer, slot * this.stride, this.paramData);
  }

  private submitChunk(brushes: readonly Brush[], withSteps: boolean): void {
    const encoder = this.device.createCommandEncoder({ label: 'tick' });
    const pass = encoder.beginComputePass();
    let slot = 0;

    pass.setPipeline(this.brushPipeline);
    for (const brush of brushes) {
      this.writeParams(slot, 0, brush);
      pass.setBindGroup(0, this.computeGroup, [slot * this.stride]);
      const groups = Math.ceil((brush.radius * 2 + 1) / 8);
      pass.dispatchWorkgroups(groups, groups);
      slot += 1;
    }

    if (withSteps) {
      pass.setPipeline(this.stepPipeline);
      const firstStep = this.tick * STEPS_PER_TICK;
      const groupsX = Math.ceil(this.width / 2 / 8);
      const groupsY = Math.ceil(this.height / 2 / 8);
      for (let s = 0; s < STEPS_PER_TICK; s++) {
        this.writeParams(slot, firstStep + s, null);
        pass.setBindGroup(0, this.computeGroup, [slot * this.stride]);
        pass.dispatchWorkgroups(groupsX, groupsY);
        slot += 1;
      }
    }

    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }
}
