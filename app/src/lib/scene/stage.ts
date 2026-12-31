// Rysowanie sceny 3D (three.js). Moduł nie zna warstw programu: dostaje siatkę terenu, trójkąty, linie i punkty
// we współrzędnych mapy (wschód, północ, wysokość), a oddaje trafienia myszy w tych samych współrzędnych.
import { gpuPower } from '../gpu.svelte'
import {
  AmbientLight,
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Fog,
  Group,
  Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PCFShadowMap,
  Object3D,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  RepeatWrapping,
  Scene,
  Sphere,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector3,
  WebGLRenderer,
} from 'three'
import { MapControls } from 'three/addons/controls/MapControls.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import type { ModelScene } from '../grid-engine'
import { Dots, Triangles, type Ray } from './hits'
import type { Eye } from './snap3'
import { heightAt, hitTerrain, range, type HeightGrid, type P3 } from './terrain'
import { dur, MOTION } from '../motion'

export type Rgb = [number, number, number]

/** Treść jednej warstwy: trójkąty, odcinki i punkty z kolorem i numerem obiektu. */
export interface Content {
  /** Po 9 liczb na trójkąt. */
  tri: number[]
  triOf: number[]
  triColor: Rgb[]
  /** Po 6 liczb na odcinek. */
  seg: number[]
  segColor: Rgb[]
  dots: number[]
  dotOf: number[]
  dotColor: Rgb[]
  /** Krawędzie ścian, po 6 liczb. */
  edges: number[]
}
export const emptyContent = (): Content => ({ tri: [], triOf: [], triColor: [], seg: [], segColor: [], dots: [], dotOf: [], dotColor: [], edges: [] })

export interface Hit {
  at: P3
  layer?: string
  feature?: number
}

const ORANGE = 0xf97316

export class Stage {
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  readonly camera = new PerspectiveCamera(50, 1, 0.5, 100_000)
  readonly controls: MapControls
  /** Wszystko poza światłami; skala Z to przewyższenie. */
  private readonly world = new Group()
  private readonly layers = new Map<string, Object3D>()
  private readonly sketch = new Group()
  private readonly marks = new Group()
  private readonly handles = new Group()
  private origin: P3 = [0, 0, 0]
  private size = 1000
  private grid: HeightGrid | null = null
  private terrain: Mesh | null = null
  private ground = 1
  private queued = false
  private readonly watch: ResizeObserver
  private readonly el: HTMLElement
  onrender: (() => void) | null = null
  private readonly sun = new DirectionalLight(0xffffff, 2)
  private readonly sky = new AmbientLight(0xffffff, 2)
  /** Kierunek do prawdziwego słońca; bez niego światło z północnego zachodu i bez cieni. */
  private sunDir: P3 | null = null

  constructor(el: HTMLElement) {
    this.el = el
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: gpuPower() })
    this.sharp = Math.min(2, window.devicePixelRatio)
    this.ratio = this.sharp
    // Odczyt dziennika kompilacji zatrzymuje stronę do jej końca.
    this.renderer.debug.checkShaderErrors = false
    this.renderer.setPixelRatio(this.ratio)
    el.append(this.renderer.domElement)
    this.camera.up.set(0, 0, 1)
    // Gesty jak na mapie 2D: lewy przycisk i jeden palec przesuwają, prawy i dwa palce obracają i pochylają.
    this.controls = new MapControls(this.camera, this.renderer.domElement)
    this.controls.maxPolarAngle = Math.PI * 0.49
    this.controls.zoomToCursor = true
    this.controls.minDistance = 1
    this.controls.enableDamping = dur(1) > 0
    this.controls.dampingFactor = 0.14
    this.controls.addEventListener('change', () => this.wake())
    this.controls.addEventListener('start', () => {
      // Własny ruch użytkownika przerywa przelot kamery.
      this.land()
      this.held = true
      this.wake()
    })
    this.controls.addEventListener('end', () => (this.held = false))
    // Cienie zmieniają się tylko razem z treścią i światłem, a nie przy ruchu kamery.
    this.renderer.shadowMap.type = PCFShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.scene.add(this.sky, this.sun, this.sun.target, this.world)
    this.light()
    this.world.add(this.sketch, this.marks, this.handles)
    this.watch = new ResizeObserver(() => this.resize())
    this.watch.observe(el)
    this.resize()
  }

  private resize() {
    const [w, h] = [Math.max(1, this.el.clientWidth), Math.max(1, this.el.clientHeight)]
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.render()
  }

  render() {
    if (this.queued || this.moving) return
    this.queued = true
    requestAnimationFrame(() => {
      this.queued = false
      if (!this.moving) this.draw()
    })
  }

  /** Rozdzielczość pełna i bieżąca: w ruchu spada, gdy karta graficzna nie nadąża. */
  private readonly sharp: number
  private ratio: number
  private held = false
  private moving = false
  private still = 0
  private pace = 16
  private last = 0
  /** Ruch kamery: klatka po klatce, aż wygaśnie bezwładność. */
  private wake() {
    this.still = 0
    if (this.moving) return
    this.moving = true
    this.last = 0
    this.pace = 16
    const step = (now: number) => {
      if (this.closed) return
      if (this.last) this.adapt(now - this.last)
      this.last = now
      const moved = this.controls.update()
      // Bez ruchu przez kilka klatek: koniec, z obrazem w pełnej rozdzielczości.
      if (moved || this.held) this.still = 0
      else if (++this.still > 3) {
        this.moving = false
        this.setRatio(this.sharp)
        this.draw()
        this.onrest?.()
        for (const f of this.waiting.splice(0)) f()
        return
      }
      this.draw()
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }
  /** Dobiera rozdzielczość do czasu klatki; wraca do pełnej po zatrzymaniu. */
  private adapt(ms: number) {
    // Przerwa w ruchu albo praca w tle to nie wolna karta graficzna.
    if (ms > 250) return
    this.pace += (ms - this.pace) * 0.2
    if (this.pace > 30 && this.ratio > 0.6) {
      this.setRatio(Math.max(0.6, this.ratio * 0.75))
      this.pace = 20
    }
  }
  private setRatio(r: number) {
    if (r === this.ratio) return
    this.ratio = r
    this.renderer.setPixelRatio(r)
    this.world.traverse((o) => {
      if (o instanceof Points) (o.material as PointsMaterial).size = (o.userData as { size: number }).size * r
    })
  }
  private readonly waiting: (() => void)[] = []
  /** Czeka, aż kamera stanie: podmiana terenu w trakcie ruchu byłaby widocznym zacięciem. */
  calm(): Promise<void> {
    return this.moving && !this.closed ? new Promise((r) => this.waiting.push(r)) : Promise.resolve()
  }
  private closed = false
  /** Kamera się zatrzymała. */
  onrest: (() => void) | null = null

  private draw() {
    const { camera, controls } = this
    // Kamera nie wchodzi pod teren.
    const g = this.grid
    const floor = g ? (heightAt(g, camera.position.x + this.origin[0], camera.position.y + this.origin[1]) - this.origin[2]) * this.world.scale.z : NaN
    if (camera.position.z < floor + 0.5) camera.position.z = floor + 0.5
    const d = camera.position.distanceTo(controls.target)
    camera.near = Math.max(0.05, d / 400)
    camera.far = Math.max(d * 40, this.size * 12)
    camera.updateProjectionMatrix()
    this.renderer.render(this.scene, camera)
    this.onrender?.()
  }

  /** Treść sceny się zmieniła: cienie do przeliczenia. */
  private changed() {
    if (this.sunDir) this.light()
    this.render()
  }

  /** Światło i cienie według `sunDir`. */
  private light() {
    const { sun, sky } = this
    const day = this.sunDir
    const flip = this.renderer.shadowMap.enabled !== !!day
    this.renderer.shadowMap.enabled = !!day
    sun.castShadow = !!day && day[2] > 0
    this.world.traverse((o) => {
      const m = o as Mesh
      if (!m.isMesh || o instanceof LineSegments2) return
      m.castShadow = m.receiveShadow = !!day
      // Zdjęcia na modelu mają własne światło i zwykle nie są cieniowane; ze słońcem muszą przyjąć cień.
      const list = Array.isArray(m.material) ? m.material : [m.material]
      const next = list.map((k) => {
        const plain = k instanceof MeshBasicMaterial
        if ((day && !plain) || (!day && !(k.userData.photo as boolean | undefined))) return k
        const { map, side, vertexColors, transparent, opacity } = k as MeshBasicMaterial
        const made = new (day ? MeshLambertMaterial : MeshBasicMaterial)({ map, side, vertexColors, transparent, opacity })
        made.userData.photo = !!day
        k.dispose()
        return made
      })
      if (next.some((k, i) => k !== list[i])) m.material = Array.isArray(m.material) ? next : next[0]
      if (flip) for (const k of next) k.needsUpdate = true
    })
    if (!day) {
      // Oświetlenie z północnego zachodu, jak w cieniowaniu rzeźby.
      sun.position.set(-1, 1, 1.6)
      sun.target.position.set(0, 0, 0)
      // Suma na poziomej powierzchni to dokładnie barwa obrazu: płaski teren wygląda jak mapa 2D.
      sun.intensity = 1.9
      sky.intensity = Math.PI - (1.9 * 1.6) / Math.hypot(1, 1, 1.6)
      return
    }
    const up = day[2]
    sun.intensity = up > 0 ? 3 * Math.min(1, 0.35 + up * 1.6) : 0
    sky.intensity = up > 0 ? 1.3 : 0.7
    // Kula obejmująca całą treść: poza nią nic nie rzuca ani nie przyjmuje cienia.
    const box = new Box3()
    this.world.updateMatrixWorld()
    for (const o of [this.terrain, ...this.layers.values()]) if (o && !(o instanceof Points)) box.expandByObject(o)
    if (box.isEmpty()) return
    const ball = box.getBoundingSphere(new Sphere())
    const r = Math.max(1, ball.radius)
    sun.target.position.copy(ball.center)
    sun.position.set(day[0], day[1], day[2]).multiplyScalar(2 * r).add(ball.center)
    const cam = sun.shadow.camera
    Object.assign(cam, { left: -r, right: r, top: r, bottom: -r, near: 0.1 * r, far: 4 * r })
    cam.updateProjectionMatrix()
    const side = Math.min(4096, this.renderer.capabilities.maxTextureSize)
    if (sun.shadow.mapSize.x !== side) {
      sun.shadow.mapSize.set(side, side)
      sun.shadow.map?.dispose()
      sun.shadow.map = null
    }
    // Odsunięcie o półtora piksela mapy cienia: bez niego powierzchnie cieniują same siebie.
    sun.shadow.normalBias = (3 * r) / side
    sun.shadow.bias = -0.0002
    this.renderer.shadowMap.needsUpdate = true
  }

  /** Kierunek do słońca `[wschód, północ, góra]`; `null` wraca do zwykłego światła bez cieni. */
  setSun(dir: P3 | null) {
    this.sunDir = dir
    this.light()
    this.render()
  }

  private local(p: ArrayLike<number>, k = 0): P3 {
    return [p[k] - this.origin[0], p[k + 1] - this.origin[1], p[k + 2] - this.origin[2]]
  }
  private toLocal(v: number[]): Float32Array {
    const out = new Float32Array(v.length)
    for (let i = 0; i < v.length; i++) out[i] = v[i] - this.origin[i % 3]
    return out
  }

  private static drop(o: Object3D) {
    o.removeFromParent()
    o.traverse((x) => {
      const m = x as Mesh
      m.geometry?.dispose()
      for (const k of Array.isArray(m.material) ? m.material : m.material ? [m.material as Material] : []) {
        if (k.userData.kept) continue
        ;(k as MeshLambertMaterial).map?.dispose()
        k.dispose()
      }
    })
  }

  /** Początek układu sceny: bez niego pojedyncza precyzja karty graficznej gubi decymetry. */
  setOrigin(bbox: number[], z: number) {
    this.origin = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2, z]
    this.size = Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1])
  }

  /** Bez `image` teren zatrzymuje dotychczasowy obraz (ten sam obszar). */
  setTerrain(g: HeightGrid, image?: Texture | null) {
    if (this.terrain) Stage.drop(this.terrain)
    this.grid = g
    this.terrain = this.relief3(g, 'teren', image)
    this.terrain.name = 'teren'
    this.world.add(this.terrain)
    this.setGround(this.ground)
    this.changed()
  }
  /**
   * Dalekie tło: rzadka siatka dookoła sceny. Pod sceną jej węzły schodzą niżej, więc nie przebija dokładnego terenu,
   * a za jego brzegiem nie widać pustki.
   */
  setFar(g: HeightGrid | null, image: Texture | null = null) {
    if (this.far) Stage.drop(this.far)
    this.far = null
    const near = this.grid
    if (g && near) {
      const [x0, y0, x1, y1] = near.bbox
      const [sx, sy] = [(g.bbox[2] - g.bbox[0]) / (g.cols - 1), (g.bbox[3] - g.bbox[1]) / (g.rows - 1)]
      const at = (k: number) => [g.bbox[0] + (k % g.cols) * sx, g.bbox[1] + Math.floor(k / g.cols) * sy]
      const low = (range(near)?.[0] ?? 0) - 0.02 * (x1 - x0)
      const under = new Set<number>()
      for (let k = 0; k < g.z.length; k++) {
        const [x, y] = at(k)
        if (x > x0 && x < x1 && y > y0 && y < y1) under.add(k)
      }
      for (const k of under) g.z[k] = Math.min(g.z[k], low)
      this.far = this.relief3(g, 'dal', image)
      this.far.renderOrder = -1
      this.world.add(this.far)
      // Horyzont zanika w barwie nieba.
      const reach = Math.min(g.bbox[2] - g.bbox[0], g.bbox[3] - g.bbox[1]) / 2
      this.scene.fog = new Fog(0xe6eef9, reach * 0.55, reach * 1.05)
    } else this.scene.fog = null
    this.changed()
  }
  private far: Mesh | null = null

  /** Siatka z obrazem mapy albo w barwach wysokości. */
  private relief3(g: HeightGrid, key: string, image: Texture | null | undefined): Mesh {
    const { cols, rows, z } = g
    const pos = new Float32Array(3 * cols * rows)
    const uv = new Float32Array(2 * cols * rows)
    const color = new Float32Array(3 * cols * rows)
    const [lo, hi] = range(g) ?? [0, 1]
    const c = new Color()
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * cols + i
        const [u, v] = [i / (cols - 1), j / (rows - 1)]
        const p = this.local([g.bbox[0] + u * (g.bbox[2] - g.bbox[0]), g.bbox[1] + v * (g.bbox[3] - g.bbox[1]), Number.isFinite(z[k]) ? z[k] : lo])
        pos.set(p, 3 * k)
        uv.set([u, v], 2 * k)
        // Barwy hipsometryczne, widoczne bez obrazu mapy.
        const t = hi > lo && Number.isFinite(z[k]) ? (z[k] - lo) / (hi - lo) : 0
        c.setHSL(0.33 - 0.25 * t, 0.35, 0.62 + 0.15 * t)
        color.set([c.r, c.g, c.b], 3 * k)
      }
    }
    const index: number[] = []
    for (let j = 0; j + 1 < rows; j++) {
      for (let i = 0; i + 1 < cols; i++) {
        const a = j * cols + i
        const [b, d, e] = [a + 1, a + cols, a + cols + 1]
        if (Number.isFinite(z[a] + z[b] + z[e])) index.push(a, b, e)
        if (Number.isFinite(z[a] + z[e] + z[d])) index.push(a, e, d)
      }
    }
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(pos, 3))
    geo.setAttribute('uv', new BufferAttribute(uv, 2))
    geo.setAttribute('color', new BufferAttribute(color, 3))
    geo.setIndex(index)
    geo.computeVertexNormals()
    const material = this.keep(key, () => new MeshLambertMaterial({ side: DoubleSide, vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }))
    if (image !== undefined) Stage.dress(material, image)
    return new Mesh(geo, material)
  }
  /** Podmienia obraz materiału terenu; bez obrazu widać barwy wysokości. */
  private static dress(m: MeshLambertMaterial, image: Texture | null) {
    if (m.map === image) return
    m.map?.dispose()
    // Program karty graficznej jest inny tylko dla materiału z obrazem i bez niego.
    if (!m.map !== !image) m.needsUpdate = true
    m.map = image
    m.vertexColors = !image
  }

  /** Obraz mapy gotowy do położenia na terenie. */
  async texture(image: string | HTMLCanvasElement): Promise<Texture> {
    const t = typeof image === 'string' ? await new TextureLoader().loadAsync(image) : new Texture(image)
    t.needsUpdate = true
    t.colorSpace = SRGBColorSpace
    t.anisotropy = this.renderer.capabilities.getMaxAnisotropy()
    return t
  }

  /** Obraz mapy na terenie (adres albo gotowe płótno); `null` zostawia barwy wysokości. */
  async setImage(image: string | HTMLCanvasElement | null) {
    this.setTexture(image ? await this.texture(image) : null)
  }
  setTexture(texture: Texture | null) {
    const m = this.terrain?.material as MeshLambertMaterial | undefined
    if (!m) return texture?.dispose()
    Stage.dress(m, texture)
    this.changed()
  }

  /**
   * Materiały powstają raz i są wspólne (modele z teksturami mają własne). Usunięcie ostatniego użycia kasuje też program karty
   * graficznej, więc nowy materiał przy każdym ruchu kursora albo przeniesieniu sceny kompilowałby go od nowa.
   */
  private readonly kept = new Map<string, Material>()
  private keep<M extends Material>(key: string, make: () => M): M {
    let m = this.kept.get(key) as M | undefined
    if (!m) {
      m = make()
      m.userData.kept = true
      this.kept.set(key, m)
    }
    return m
  }

  private fat(seg: number[], colors: Rgb[] | null, width: number, color: number, over = false): LineSegments2 {
    const g = new LineSegmentsGeometry()
    g.setPositions(this.toLocal(seg))
    if (colors) {
      const k = new Color()
      g.setColors(
        colors.flatMap((c) => {
          k.setRGB(...c, SRGBColorSpace)
          return [k.r, k.g, k.b, k.r, k.g, k.b]
        }),
      )
    }
    const make = () => new LineMaterial({ color: colors ? 0xffffff : color, linewidth: width, vertexColors: !!colors, depthTest: !over })
    const m = this.keep(`l${width}/${colors ? '' : color}/${over}`, make)
    const l = new LineSegments2(g, m)
    l.renderOrder = over ? 10 : 1
    return l
  }

  /**
   * Warstwa w kawałkach: `changed` to nowa treść kawałków, a pozostałe z `all` zostają na karcie graficznej bez zmian.
   * Zmiana jednego obiektu nie przesyła więc całej warstwy.
   */
  setLayer(id: string, all: ReadonlySet<string>, changed: ReadonlyMap<string, Content>) {
    let group = this.layers.get(id)
    if (!group) {
      group = new Group()
      group.name = id
      this.layers.set(id, group)
      this.world.add(group)
    }
    for (const part of [...group.children]) if (!all.has(part.name) || changed.has(part.name)) Stage.drop(part)
    for (const [name, c] of changed) group.add(this.chunk(id, name, c))
    this.changed()
  }
  private chunk(id: string, name: string, c: Content): Group {
    const group = new Group()
    group.name = name
    if (c.tri.length) {
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(this.toLocal(c.tri), 3))
      const color = new Float32Array(c.tri.length)
      const k = new Color()
      c.triColor.forEach((x, i) => {
        k.setRGB(...x, SRGBColorSpace)
        for (let v = 0; v < 3; v++) color.set([k.r, k.g, k.b], 9 * i + 3 * v)
      })
      g.setAttribute('color', new BufferAttribute(color, 3))
      g.computeVertexNormals()
      const m = new Mesh(g, this.keep('solid', () => new MeshLambertMaterial({ vertexColors: true, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })))
      m.userData = { layer: id, of: c.triOf }
      group.add(m)
    }
    if (c.edges.length) group.add(this.fat(c.edges, null, 1, 0x334155))
    if (c.seg.length) group.add(this.fat(c.seg, c.segColor, 2.5, 0))
    if (c.dots.length) group.add(this.dots(c.dots, c.dotColor.flat(), 7, { layer: id, of: c.dotOf }))
    return group
  }

  /** Krycie terenu 0–1. Przez przezroczysty teren widać obiekty pod nim i można je wskazać. */
  setGround(opacity: number) {
    this.ground = opacity
    const m = this.terrain?.material as MeshLambertMaterial | undefined
    if (!m || (m.opacity === opacity && m.transparent === opacity < 1)) return
    m.opacity = opacity
    m.transparent = opacity < 1
    m.depthWrite = opacity === 1
    m.needsUpdate = true
    this.changed()
  }

  /** Chmura punktów: kolory 0–255. */
  setCloud(id: string, xyz: Float64Array | null, rgb: Uint8Array, size: number) {
    const old = this.layers.get(id)
    if (old) Stage.drop(old)
    this.layers.delete(id)
    if (xyz?.length) {
      const o = this.dots(
        xyz as unknown as number[],
        Array.from(rgb, (v) => v / 255),
        size,
        { layer: id },
      )
      this.layers.set(id, o)
      this.world.add(o)
    }
    this.changed()
  }

  /** Model z teksturami. Zdjęcia mają już światło, więc części z teksturą nie są cieniowane. */
  async setModel(id: string, m: ModelScene, opacity: number) {
    const top = Math.min(8192, this.renderer.capabilities.maxTextureSize)
    const textures = await Promise.all(
      m.images.map(async (blob) => {
        try {
          let image = await createImageBitmap(blob)
          const k = top / Math.max(image.width, image.height)
          if (k < 1) {
            const small = await createImageBitmap(image, { resizeWidth: Math.floor(image.width * k), resizeHeight: Math.floor(image.height * k), resizeQuality: 'high' })
            image.close()
            image = small
          }
          const t = new Texture(image)
          t.flipY = false
          t.colorSpace = SRGBColorSpace
          t.wrapS = t.wrapT = RepeatWrapping
          t.anisotropy = 4
          t.needsUpdate = true
          return t
        } catch {
          // Uszkodzone zdjęcie: część zostaje w barwie materiału.
          return null
        }
      }),
    )
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(m.position, 3))
    if (m.uv) g.setAttribute('uv', new BufferAttribute(m.uv, 2))
    const c = new Color()
    if (m.color) {
      const color = new Float32Array((m.color.length / 4) * 3)
      for (let i = 0, k = 0; i < m.color.length; i += 4, k += 3) {
        c.setRGB(m.color[i] / 255, m.color[i + 1] / 255, m.color[i + 2] / 255, SRGBColorSpace)
        color[k] = c.r
        color[k + 1] = c.g
        color[k + 2] = c.b
      }
      g.setAttribute('color', new BufferAttribute(color, 3))
    }
    g.setIndex(new BufferAttribute(m.index, 1))
    g.computeVertexNormals()
    const materials = m.parts.map((p, i) => {
      g.addGroup(p.start * 3, p.count * 3, i)
      const map = p.image === null || !m.uv ? null : textures[p.image]
      const alpha = opacity * (p.color[3] / 255 || 1)
      const base = { side: DoubleSide, vertexColors: !!m.color, transparent: alpha < 1, opacity: alpha }
      if (map) return new MeshBasicMaterial({ ...base, map })
      // Barwy wierzchołków mnożą się przez barwę materiału, więc przy nich jest biała.
      c.setRGB(...(m.color ? [1, 1, 1] : p.color.slice(0, 3).map((v) => v / 255)) as Rgb, SRGBColorSpace)
      return new MeshLambertMaterial({ ...base, color: c.clone() })
    })
    const mesh = new Mesh(g, materials)
    mesh.name = id
    mesh.userData = { layer: id }
    mesh.position.set(...this.local(m.origin))
    const old = this.layers.get(id)
    if (old) Stage.drop(old)
    const group = new Group()
    group.name = id
    group.add(mesh)
    this.layers.set(id, group)
    this.world.add(group)
    this.changed()
  }

  private dots(xyz: number[], rgb: number[], size: number, data: object, over = false): Points {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(this.toLocal(xyz), 3))
    const color = new Float32Array(rgb.length)
    const c = new Color()
    for (let i = 0; i < rgb.length; i += 3) {
      c.setRGB(rgb[i], rgb[i + 1], rgb[i + 2], SRGBColorSpace)
      color.set([c.r, c.g, c.b], i)
    }
    g.setAttribute('color', new BufferAttribute(color, 3))
    const make = () => new PointsMaterial({ size: size * this.ratio, sizeAttenuation: false, vertexColors: true, depthTest: !over })
    const material = this.keep(`p${size}/${over}`, make)
    material.size = size * this.ratio
    const p = new Points(g, material)
    p.userData = { ...data, size }
    return p
  }

  keepLayers(ids: Set<string>) {
    for (const [id, o] of this.layers) {
      if (ids.has(id)) continue
      Stage.drop(o)
      this.layers.delete(id)
    }
    this.changed()
  }

  /** Wyróżnione obrysy zaznaczonych obiektów, zawsze na wierzchu. */
  setMarks(seg: number[]) {
    for (const o of [...this.marks.children]) Stage.drop(o)
    if (seg.length) this.marks.add(this.fat(seg, null, 4, ORANGE, true))
    this.render()
  }

  /** Szkic: obrys (`closed`: z odcinkiem zamykającym), postawione wierzchołki i miejsce następnego. */
  setSketch(s: { line: P3[]; dots: P3[]; closed?: boolean; next?: P3 | null; snapped?: boolean; drop?: number | null } | null) {
    for (const o of [...this.sketch.children]) Stage.drop(o)
    if (!s) return this.render()
    const seg: number[] = []
    for (let i = 0; i + 1 < s.line.length; i++) seg.push(...s.line[i], ...s.line[i + 1])
    if (s.closed && s.line.length > 2) seg.push(...s.line[s.line.length - 1], ...s.line[0])
    if (seg.length) this.sketch.add(this.fat(seg, null, 3, 0xdc2626, true))
    // Pion do powierzchni pokazuje, nad którym miejscem jest wierzchołek.
    if (s.next && s.drop !== null && s.drop !== undefined && Number.isFinite(s.drop)) this.sketch.add(this.fat([...s.next, s.next[0], s.next[1], s.drop], null, 1.5, 0x475569, true))
    const dot = (list: P3[], rgb: Rgb, size: number) => {
      if (!list.length) return
      const p = this.dots(list.flat(), list.flatMap(() => rgb), size, {}, true)
      p.renderOrder = 11
      this.sketch.add(p)
    }
    dot(s.dots, [0.86, 0.15, 0.15], 9)
    if (s.next) dot([s.next], s.snapped ? [0.98, 0.45, 0.09] : [0.86, 0.15, 0.15], s.snapped ? 13 : 6)
    this.render()
  }

  /** Uchwyty poprawianego obiektu: krawędzie, wierzchołki, środki krawędzi, wybrany wierzchołek i uchwyt wysokości. */
  setHandles(h: { seg: number[]; nodes: P3[]; mids: P3[]; active: P3 | null; up: P3 | null } | null) {
    for (const o of [...this.handles.children]) Stage.drop(o)
    if (h) {
      if (h.seg.length) this.handles.add(this.fat(h.seg, null, 2.5, 0xdc2626, true))
      if (h.active && h.up) this.handles.add(this.fat([...h.active, ...h.up], null, 3, 0x2563eb, true))
      const dot = (list: P3[], rgb: Rgb, size: number) => {
        if (!list.length) return
        const p = this.dots(list.flat(), list.flatMap(() => rgb), size, {}, true)
        p.renderOrder = 12
        this.handles.add(p)
      }
      dot(h.mids, [0.95, 0.6, 0.6], 7)
      dot(h.nodes, [0.86, 0.15, 0.15], 11)
      if (h.active) dot([h.active], [0.98, 0.45, 0.09], 14)
      if (h.up) dot([h.up], [0.15, 0.39, 0.92], 15)
    }
    this.render()
  }

  /** Przewyższenie i jego część widoczna w trakcie przelotu (0: teren płaski jak na mapie). */
  private exaggeration = 1
  private relief = 1
  private stretch() {
    this.world.scale.z = Math.max(1e-3, this.exaggeration * this.relief)
  }
  setExaggeration(k: number) {
    this.exaggeration = k
    this.stretch()
    this.changed()
  }

  private flight = 0
  /** Odległość kamery, z której widać `height` metrów w pionie ekranu. */
  private away = (height: number) => height / 2 / Math.tan((this.camera.fov * Math.PI) / 360)
  private ground0(x: number, y: number): number {
    const z = this.grid ? heightAt(this.grid, x + this.origin[0], y + this.origin[1]) : NaN
    return Number.isFinite(z) ? z - this.origin[2] : 0
  }

  /** Miejsce, wokół którego krąży kamera, i rozmiar widoku [m] w tym miejscu. */
  looking(): { center: [number, number]; view: [number, number] } {
    const v = this.mapView()
    return { center: v.center, view: [v.res * this.el.clientWidth, v.res * this.el.clientHeight] }
  }
  /** Nowy początek układu: kamera zostaje w tym samym miejscu mapy. Treść trzeba zbudować od nowa. */
  rebase(bbox: number[], z: number) {
    const o = this.origin
    this.setOrigin(bbox, z)
    const by = new Vector3(o[0] - this.origin[0], o[1] - this.origin[1], (o[2] - this.origin[2]) * this.world.scale.z)
    this.camera.position.add(by)
    this.controls.target.add(by)
    this.keepLayers(new Set())
    this.setSketch(null)
  }

  /** Kierunek, w który patrzy kamera: azymut w układzie mapy [rad]. */
  heading(): number {
    const e = this.camera.matrixWorld.elements
    // Oś Y ekranu: z góry pokazuje kierunek na mapie, a przy pochyleniu wystarcza jej rzut.
    return Math.atan2(e[4], e[5])
  }

  /** Z góry i płasko, dokładnie jak mapa 2D o tym środku, wysokości widoku [m] i kierunku. */
  asMap(center: number[], height: number, heading: number) {
    const [x, y] = [center[0] - this.origin[0], center[1] - this.origin[1]]
    const d = this.away(height)
    this.land()
    this.relief = 0
    this.stretch()
    this.controls.target.set(x, y, 0)
    this.camera.position.set(x - Math.sin(heading) * d * 1e-4, y - Math.cos(heading) * d * 1e-4, d)
    this.controls.update()
    this.draw()
  }
  /** Mapa 2D, która pokaże to samo miejsce: środek, metry na piksel i kierunek. */
  mapView(): { center: [number, number]; res: number; heading: number } {
    const t = this.controls.target
    const height = 2 * this.camera.position.distanceTo(t) * Math.tan((this.camera.fov * Math.PI) / 360)
    return { center: [t.x + this.origin[0], t.y + this.origin[1]], res: height / Math.max(1, this.el.clientHeight), heading: this.heading() }
  }

  /** Przelot do widoku z góry (`top`), z boku (`side`, z pochyleniem) albo do mapy (`map`: z góry i na płasko). */
  view(kind: 'top' | 'side' | 'map', smooth = true, north = kind !== 'map'): Promise<void> {
    const t0 = this.controls.target.clone()
    const d = this.camera.position.distanceTo(t0)
    const a = north ? 0 : this.heading()
    const relief = kind === 'map' ? 0 : 1
    const target = new Vector3(t0.x, t0.y, relief * this.exaggeration * this.ground0(t0.x, t0.y))
    const [out, up] = kind === 'side' ? [0.8, 0.6] : [1e-4, 1]
    const to = new Vector3(target.x - Math.sin(a) * d * out, target.y - Math.cos(a) * d * out, target.z + d * up)
    return this.fly(to, target, relief, smooth ? dur(MOTION.slow * 2.5) : 0)
  }
  /** Przybliża (`k` mniejsze od 1) albo oddala od środka widoku. */
  zoom(k: number) {
    const t = this.controls.target
    void this.fly(this.camera.position.clone().sub(t).multiplyScalar(k).add(t), t.clone(), this.relief, dur(MOTION.base))
  }
  turnNorth() {
    const [t, p] = [this.controls.target, this.camera.position]
    const [flat, up] = [Math.hypot(p.x - t.x, p.y - t.y), p.z - t.z]
    void this.fly(new Vector3(t.x, t.y - Math.max(flat, 1e-3), t.z + up), t.clone(), this.relief, dur(MOTION.slow))
  }
  /** Blokuje obracanie: zostaje przesuwanie, przybliżanie i pochylanie. */
  lockTurn(on: boolean) {
    const a = this.controls.getAzimuthalAngle()
    this.controls.minAzimuthAngle = on ? a : -Infinity
    this.controls.maxAzimuthAngle = on ? a : Infinity
  }

  private fly(to: Vector3, target: Vector3, relief: number, ms: number): Promise<void> {
    this.land()
    const { camera, controls } = this
    // Resztka bezwładności po geście dokładałaby się do przelotu i zmieniała jego koniec.
    const damping = controls.enableDamping
    controls.enableDamping = false
    controls.update()
    controls.enableDamping = damping
    const [p0, t0, r0] = [camera.position.clone(), controls.target.clone(), this.relief]
    // Gest w trakcie narastania terenu przerwałby je skokiem; zwykły przelot wolno przerwać.
    controls.enabled = relief === r0
    const put = (e: number) => {
      controls.target.lerpVectors(t0, target, e)
      // Kamera po łuku wokół celu: odległość i kąty zmieniają się równo, więc obraz się nie „zapada”.
      const [a, b] = [new Vector3().subVectors(p0, t0), new Vector3().subVectors(to, target)]
      const [ra, rb] = [a.length(), b.length()]
      const az = (v: Vector3) => Math.atan2(v.x, v.y)
      let turn = az(b) - az(a)
      if (turn > Math.PI) turn -= 2 * Math.PI
      if (turn < -Math.PI) turn += 2 * Math.PI
      const [ia, ib] = [Math.acos(Math.min(1, a.z / ra)), Math.acos(Math.min(1, b.z / rb))]
      const [r, i, z] = [ra + (rb - ra) * e, ia + (ib - ia) * e, az(a) + turn * e]
      camera.position.set(Math.sin(i) * Math.sin(z) * r, Math.sin(i) * Math.cos(z) * r, Math.cos(i) * r).add(controls.target)
      this.relief = r0 + (relief - r0) * e
      this.stretch()
      controls.update()
    }
    return new Promise((done) => {
      this.landed = done
      if (!ms) {
        put(1)
        this.changed()
        this.land()
        return
      }
      const start = performance.now()
      // Znacznik przelotu dla testów (czekają z kliknięciem na koniec ruchu kamery).
      this.renderer.domElement.dataset.flying = ''
      const step = () => {
        const k = Math.min(1, (performance.now() - start) / ms)
        // Łagodny start i koniec ruchu kamery.
        put(k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2)
        this.wake()
        if (k < 1) this.flight = requestAnimationFrame(step)
        else {
          if (this.sunDir) this.light()
          this.land()
        }
      }
      this.flight = requestAnimationFrame(step)
    })
  }
  private landed: (() => void) | null = null
  /** Koniec przelotu kamery (także przerwanego). */
  private land() {
    cancelAnimationFrame(this.flight)
    if (this.landed && this.relief !== 1 && this.relief !== 0) {
      this.relief = 1
      this.stretch()
    }
    this.controls.enabled = true
    delete this.renderer.domElement.dataset.flying
    this.landed?.()
    this.landed = null
  }

  /** Promień z kamery przez miejsce okna, we współrzędnych lokalnych sceny bez przewyższenia. */
  ray(x: number, y: number): Ray {
    const b = this.renderer.domElement.getBoundingClientRect()
    const v = new Vector3(((x - b.left) / b.width) * 2 - 1, 1 - ((y - b.top) / b.height) * 2, 0.5)
    // Kliknięcie może przyjść przed następną klatką, która odświeżyłaby położenie kamery.
    this.camera.updateMatrixWorld()
    v.unproject(this.camera).sub(this.camera.position).normalize()
    const k = this.world.scale.z
    const o = this.camera.position
    return { o: [o.x, o.y, o.z / k], d: [v.x, v.y, v.z / k] }
  }
  /** Kamera do przyciągania na ekranie; miejsca na ekranie liczy się od rogu sceny. */
  eye(): Eye {
    this.camera.updateMatrixWorld()
    this.world.updateMatrixWorld()
    const m = new Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).multiply(this.world.matrixWorld)
    return { m: m.elements, origin: this.origin, w: this.el.clientWidth, h: this.el.clientHeight }
  }
  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement
  }
  /** Początek układu sceny na mapie. */
  get zero(): P3 {
    return this.origin
  }
  /** Przewyższenie, z jakim scena jest narysowana. */
  get steep(): number {
    return this.world.scale.z
  }
  /** Ile metrów ma piksel ekranu w odległości `t` od kamery. */
  pixel(t: number): number {
    return (t * 2 * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(1, this.el.clientHeight)
  }

  private readonly index = new WeakMap<Object3D, Triangles | Dots>()
  /** Siatka trafień powstaje przy pierwszym pytaniu o daną treść. */
  private indexed(o: Mesh | Points): Triangles | Dots {
    let i = this.index.get(o)
    if (!i) {
      const pos = o.geometry.getAttribute('position').array
      i = o instanceof Points ? new Dots(pos) : new Triangles(pos, o.geometry.index?.array ?? null, o.position.toArray())
      this.index.set(o, i)
    }
    return i
  }
  private *things(): Generator<Mesh | Points> {
    const list = [...this.layers.values()]
    for (let o = list.pop(); o; o = list.pop()) {
      if (o instanceof Points || (o instanceof Mesh && !(o instanceof LineSegments2))) yield o
      else if (o instanceof Group) list.push(...o.children)
    }
  }

  /** Co trafia promień (teren przezroczysty niczego nie zasłania). `solids: false` pomija warstwy. */
  along(r: Ray, solids = true, points = true): (Hit & { t: number; dot?: boolean }) | null {
    const k = this.world.scale.z
    const [ox, oy, oz] = this.origin
    const at = (t: number): P3 => [r.o[0] + t * r.d[0] + ox, r.o[1] + t * r.d[1] + oy, r.o[2] + t * r.d[2] + oz]
    const ground = this.grid && hitTerrain(this.grid, at(0), r.d)
    const from = at(0)
    const gt = ground ? Math.hypot(ground[0] - from[0], ground[1] - from[1], (ground[2] - from[2]) * k) : Infinity
    let best: (Hit & { t: number; dot?: boolean }) | null = ground ? { at: ground, t: gt } : null
    if (!solids) return best
    let d = ground && this.ground === 1 ? gt : Infinity
    const cone = this.pixel(1) * 6
    for (const o of this.things()) {
      const i = this.indexed(o)
      const data = o.userData as { layer?: string; of?: number[] }
      if (i instanceof Triangles) {
        const h = i.hit(r, d)
        if (h) best = { at: at((d = h.t)), t: d, layer: data.layer, feature: data.of?.[h.tri] }
      } else if (points) {
        // Symbol punktu jest większy niż punkt, więc wygrywa z powierzchnią, na której stoi.
        const h = i.hit(r, cone, k, d < Infinity ? d * (1 + cone * 2) : Infinity)
        if (!h) continue
        const p = o.geometry.getAttribute('position')
        d = Math.min(d, h.t)
        best = { at: [p.getX(h.index) + ox, p.getY(h.index) + oy, p.getZ(h.index) + oz], t: h.t, layer: data.layer, feature: data.of?.[h.index], dot: true }
      }
    }
    return best
  }
  /** Co jest pod kursorem (współrzędne okna). */
  pick(x: number, y: number, solids = true) {
    return this.along(this.ray(x, y), solids)
  }
  /** Najwyższa powierzchnia w miejscu mapy: teren albo dach; `NaN` poza sceną. */
  surface(x: number, y: number): number {
    const top = 1e5
    return this.along({ o: [x - this.origin[0], y - this.origin[1], top], d: [0, 0, -1] }, true, false)?.at[2] ?? NaN
  }
  /** Czy nic nie zasłania miejsca (z zapasem na przybliżony teren i krawędź, na której ono leży). */
  sees(p: P3): boolean {
    const k = this.world.scale.z
    const c = this.camera.position
    const v = [p[0] - this.origin[0] - c.x, p[1] - this.origin[1] - c.y, (p[2] - this.origin[2]) * k - c.z]
    const far = Math.hypot(v[0], v[1], v[2])
    const h = this.along({ o: [c.x, c.y, c.z / k], d: [v[0] / far, v[1] / far, v[2] / far / k] }, true, false)
    return !h || h.t > far - Math.max(0.05, far * 0.01)
  }

  png(): Promise<Blob | null> {
    this.renderer.render(this.scene, this.camera)
    return new Promise((r) => this.renderer.domElement.toBlob(r, 'image/png'))
  }

  /** Teren i bryły jako glTF (oś Y w górę, początek w środku sceny). */
  async glb(): Promise<ArrayBuffer> {
    const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js')
    const out = new Group()
    out.rotation.x = -Math.PI / 2
    out.name = `Pikieta: przesuniecie ${this.origin.join(' ')}`
    const add = (o: Object3D) => {
      const c = o.clone()
      c.name = o.name || (o.userData.layer ?? '')
      out.add(c)
    }
    if (this.terrain) add(this.terrain)
    for (const o of this.things()) add(o)
    const root = new Group()
    root.add(out)
    return (await new GLTFExporter().parseAsync(root, { binary: true })) as ArrayBuffer
  }

  destroy() {
    this.closed = true
    for (const f of this.waiting.splice(0)) f()
    this.land()
    this.watch.disconnect()
    this.controls.dispose()
    Stage.drop(this.world)
    for (const m of this.kept.values()) {
      ;(m as MeshLambertMaterial).map?.dispose()
      m.dispose()
    }
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}
