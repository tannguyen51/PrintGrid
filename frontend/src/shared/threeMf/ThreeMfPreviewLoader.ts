import { BufferAttribute, BufferGeometry, Color, DoubleSide, FileLoader, Group, Loader, Mesh, MeshStandardMaterial } from 'three'
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js'
import type { BambuPreview } from './parseBambu'

export class ThreeMfPreviewLoader extends Loader<Group> {
  load(url: string, onLoad: (group: Group) => void, onProgress?: (event: ProgressEvent) => void, onError?: (error: unknown) => void) {
    const loader = new FileLoader(this.manager).setResponseType('arraybuffer').setRequestHeader(this.requestHeader).setWithCredentials(this.withCredentials)
    loader.setPath(this.path)
    loader.load(url, data => {
      const worker = new Worker(new URL('./preview.worker.ts', import.meta.url), { type: 'module' })
      // Keep drei's loading indicator active until parsing finishes, not just downloading.
      const task = `${url}#parse3mf`
      this.manager.itemStart(task)
      const finish = () => { worker.terminate(); this.manager.itemEnd(task) }
      worker.onerror = event => { finish(); this.manager.itemError(task); onError?.(new Error(event.message)) }
      worker.onmessage = (event: MessageEvent<{ preview?: BambuPreview; standard?: ArrayBuffer; error?: string }>) => {
        try {
          if (event.data.error) throw new Error(event.data.error)
          if (event.data.standard) {
            const group = new ThreeMFLoader(this.manager).parse(event.data.standard)
            // ThreeMFLoader keeps standard 3MF colours visually but does not expose
            // material groups to the customer configurator. Add stable colour slots
            // so every source colour can be displayed and configured independently.
            const palette: string[] = []
            const slots = new Map<string, number>()
            group.traverse(child => {
              if (!(child instanceof Mesh)) return
              const material = Array.isArray(child.material) ? child.material[0] : child.material
              const value = 'color' in material ? (material.color as Color).getHexString().toUpperCase() : 'FFFFFF'
              const hex = `#${value}`
              let slot = slots.get(hex)
              if (!slot) { palette.push(hex); slot = palette.length; slots.set(hex, slot) }
              child.userData = { ...child.userData, slot, plate: '1' }
            })
            group.userData = { ...group.userData, palette, plates: ['1'], standard: true, surfacePainting: false }
            onLoad(group)
            return
          }
          const preview = event.data.preview!
          const group = new Group()
          for (const part of preview.meshes) {
            const geometry = new BufferGeometry()
            geometry.setAttribute('position', new BufferAttribute(part.positions, 3))
            geometry.setAttribute('normal', new BufferAttribute(part.normals, 3))
            const material = new MeshStandardMaterial({ color: part.color, roughness: .7, metalness: 0, side: DoubleSide })
            const mesh = new Mesh(geometry, material)
            mesh.userData = { slot: part.slot, plate: part.plate }
            group.add(mesh)
          }
          group.rotation.x = -Math.PI / 2
          group.userData = { palette: preview.palette, plates: preview.plates, triangleCount: preview.triangleCount, surfacePainting: preview.surfacePainting }
          onLoad(group)
        } catch (error) { this.manager.itemError(task); onError?.(error) }
        finally { finish() }
      }
      worker.postMessage(data, [data as ArrayBuffer])
    }, onProgress, onError)
  }
}
