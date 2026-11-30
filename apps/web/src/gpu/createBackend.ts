import { CpuBackend } from './cpuBackend';
import { GpuBackend } from './gpuBackend';
import type { SimBackend } from './backend';

export interface BackendRequest {
  width: number;
  height: number;
  /** `?backend=cpu` style override, used for demos and tests. */
  preferred?: 'webgpu' | 'cpu';
}

export async function createBackend(request: BackendRequest): Promise<SimBackend> {
  const { width, height } = request;
  if (request.preferred !== 'cpu') {
    try {
      return await GpuBackend.create({ width, height, seed: 0, withCanvas: true });
    } catch (error) {
      console.warn('WebGPU unavailable, falling back to the CPU simulation:', error);
    }
  }
  return new CpuBackend(width, height);
}
