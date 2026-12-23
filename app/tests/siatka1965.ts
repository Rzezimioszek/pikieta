/**
 * Sztuczna siatka korekt w układzie pliku `PL_grid_001.bin` (prawdziwej nie wolno rozpowszechniać): wzór
 * siedmioparametrowy z falą do ok. 0,45 m. Te same liczby co `pl1965::sample()` w `pikieta-geo`.
 */
export function sampleGrid(): Buffer {
  const b = Buffer.alloc(601 * 1021 * 32)
  const e2 = (rf: number) => (2 - 1 / rf) / rf
  const [g, k] = [e2(298.257222101), e2(298.3)]
  const rad = Math.PI / 180
  for (let i = 0; i < 601; i++)
    for (let j = 0; j < 1021; j++) {
      const [lat, lon] = [49 + i / 100, 14 + j / 100]
      const at = (i * 1021 + j) * 32
      b.writeInt32LE(200, at + 12)
      b.writeInt32LE(-200, at + 16)
      if (i < 20 || j < 20) continue
      const [s, c] = [Math.sin(lat * rad), Math.cos(lat * rad)]
      const n = 6378137 / Math.sqrt(1 - g * s * s)
      const [x, y, z] = [n * c * Math.cos(lon * rad), n * c * Math.sin(lon * rad), n * (1 - g) * s]
      const X = x + x * 0.8407644e-6 + y * 4.08960694e-6 + z * 0.25613907e-6 - 33.4297
      const Y = y - x * 4.0896065e-6 + y * 0.84076292e-6 - z * 1.73888787e-6 + 146.5746
      const Z = z - x * 0.25614618e-6 + y * 1.73888682e-6 + z * 0.84077125e-6 + 76.2865
      const p = Math.hypot(X, Y)
      let B = Math.atan2(Z, p * (1 - k))
      for (let q = 0; q < 8; q++) B = Math.atan2(Z + (6378245 / Math.sqrt(1 - k * Math.sin(B) ** 2)) * k * Math.sin(B), p)
      const wave = 400 * Math.sin(lat * 2)
      b.writeInt32LE(Math.round((B / rad - lat) * 1e8 + wave), at + 24)
      b.writeInt32LE(Math.round((Math.atan2(Y, X) / rad - lon) * 1e8 - wave), at + 28)
    }
  return b
}
