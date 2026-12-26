<script lang="ts">
  // Odbiornik GNSS: połączenie, układ wysokości, antena i poprawki NTRIP.
  import { LOCALE, T } from './i18n'
  import { onMount } from 'svelte'
  import { gps, startReceiver } from './gps.svelte'
  import { android, canConnect, forgetNtrip, HEIGHTS, keepSettings, listPorts, listStreams, NATIVE, prepareHeights, receiver, settings, startNtrip, stopNtrip, type Stream } from './receiver.svelte'

  let ports = $state<{ path: string; name: string }[]>([])
  const refresh = async () => {
    ports = await listPorts()
    if (!settings.path && ports.length) settings.path = ports[0].path
  }
  onMount(() => {
    if (android) settings.kind = 'tcp'
    void refresh()
  })
  const web = !NATIVE

  // --- Poprawki ---

  let password = $state('')
  let remember = $state(true)
  let streams = $state.raw<Stream[]>([])
  let busy = $state(false)
  let problem = $state('')
  async function load() {
    busy = true
    problem = ''
    try {
      streams = await listStreams(password)
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e)
    }
    busy = false
  }
  async function start() {
    problem = ''
    await startNtrip(password, remember)
    password = ''
  }
  const n = $derived(receiver.ntrip)
  const size = $derived(n.bytes < 1e5 ? `${(n.bytes / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} kB` : `${(n.bytes / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 1 })} MB`)

  async function heights() {
    keepSettings()
    gps.error = await prepareHeights()
  }
</script>

{#if !receiver.on}
  {#if !canConnect()}
    <p class="hint">{T('Ta przeglądarka nie łączy się z odbiornikami. Użyj Chrome albo Edge, albo aplikacji.')} {T('Możesz też podłączyć odbiornik do systemu (na Androidzie: pozorowana lokalizacja) i wybrać „To urządzenie”.')}</p>
  {:else}
    <form
      class="card"
      onsubmit={(e) => {
        e.preventDefault()
        void startReceiver()
      }}
    >
      {#if !web && !android}
        <label class="field">{T('Połączenie')}
          <select bind:value={settings.kind}><option value="serial">{T('port szeregowy (USB, Bluetooth)')}</option><option value="tcp">{T('sieć (TCP)')}</option></select>
        </label>
      {/if}
      {#if !web && settings.kind === 'tcp'}
        <div class="two">
          <label class="field">{T('Adres odbiornika')}<input required bind:value={settings.host} placeholder="192.168.42.1" autocomplete="off" spellcheck="false" /></label>
          <label class="field">{T('Port')}<input required type="number" min="1" max="65535" bind:value={settings.port} /></label>
        </div>
      {:else}
        <div class="two">
          {#if !web}
            <label class="field">{T('Port szeregowy')}<input required bind:value={settings.path} list="gnss-ports" onfocus={refresh} autocomplete="off" spellcheck="false" /></label>
            <datalist id="gnss-ports">{#each ports as p (p.path)}<option value={p.path}>{p.name}</option>{/each}</datalist>
          {/if}
          <label class="field">{T('Prędkość')}
            <select bind:value={settings.baud}>{#each [4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600] as b (b)}<option value={b}>{b}</option>{/each}</select>
          </label>
        </div>
        {#if web}<p class="hint">{T('Odbiornik Bluetooth najpierw sparuj w systemie. Przeglądarka zapyta, z którym portem się połączyć.')}</p>{/if}
      {/if}
      <div class="actions start"><button class="primary" disabled={receiver.busy}>{receiver.busy ? T('Łączenie…') : T('Połącz odbiornik')}</button></div>
    </form>
  {/if}
{/if}
{#if receiver.error}<p class="error" role="alert">{receiver.error}</p>{/if}
{#if receiver.on && !receiver.talks}
  <p class="hint" role="status">{T('Połączono, ale odbiornik nie nadaje zdań NMEA. Włącz w nim GGA, GST, GSA i RMC na tym porcie i sprawdź prędkość.')}</p>
{/if}

<div class="two">
  <label class="field">{T('Wysokości')}
    <select bind:value={settings.heights} onchange={heights}>
      {#each HEIGHTS as h (h.id)}<option value={h.id}>{h.name}</option>{/each}
      <option value="own">{T('geoida odbiornika')}</option>
      <option value="ellipsoid">{T('elipsoidalna')}</option>
      <option value="none">{T('nie zapisuj')}</option>
    </select>
  </label>
  <label class="field">{T('Antena nad punktem [m]')}<input inputmode="decimal" bind:value={settings.antenna} placeholder="2,000" onchange={keepSettings} autocomplete="off" /></label>
</div>
{#if settings.antenna.trim() && !/^\d+([.,]\d+)?$/.test(settings.antenna.trim())}<p class="error" role="alert">{T('Wpisz wysokość anteny jako liczbę.')}</p>{/if}
<label class="chk"><input type="checkbox" bind:checked={settings.onlyFixed} onchange={keepSettings} /> {T('Mierz tylko z rozwiązaniem fixed')}</label>

{#if NATIVE}
  <details open={n.on}>
    <summary>{T('Poprawki RTK (NTRIP)')}{#if n.on}: {n.connected ? T('odebrano {0}', size) : T('łączenie…')}{/if}</summary>
    <form
      onsubmit={(e) => {
        e.preventDefault()
        void start()
      }}
    >
      {#if n.on}
        <p class="hint">{settings.ntrip.mount} · {settings.ntrip.host}</p>
        <div class="actions start"><button type="button" onclick={stopNtrip}>{T('Wyłącz poprawki')}</button></div>
      {:else}
        <div class="two">
          <label class="field">{T('Serwer')}<input required bind:value={settings.ntrip.host} autocomplete="off" spellcheck="false" /></label>
          <label class="field">{T('Port')}<input required type="number" min="1" max="65535" bind:value={settings.ntrip.port} /></label>
          <label class="field">{T('Użytkownik')}<input bind:value={settings.ntrip.user} autocomplete="off" spellcheck="false" /></label>
          <label class="field">{T('Hasło')}<input type="password" bind:value={password} autocomplete="off" /></label>
        </div>
        <label class="field">{T('Strumień')}<input required bind:value={settings.ntrip.mount} list="ntrip-streams" autocomplete="off" spellcheck="false" /></label>
        <datalist id="ntrip-streams">{#each streams as s (s.mount)}<option value={s.mount}>{s.name} · {s.format}{s.network ? ` · ${T('sieciowe')}` : ''}</option>{/each}</datalist>
        {#if streams.length}<p class="hint">{T('Strumieni na serwerze: {0}. Wybierz z listy w polu.', streams.length)}</p>{/if}
        {#if !android}<label class="chk"><input type="checkbox" bind:checked={remember} /> {T('Zapamiętaj hasło w systemowym magazynie haseł')}</label>{/if}
        <div class="actions start">
          <button class="primary" disabled={!receiver.on}>{T('Włącz poprawki')}</button>
          <button type="button" disabled={busy || !settings.ntrip.host} onclick={load}>{busy ? T('Pobieranie…') : T('Pobierz listę strumieni')}</button>
          <button type="button" onclick={() => { password = ''; void forgetNtrip() }}>{T('Zapomnij hasło')}</button>
        </div>
        <p class="hint">{T('Puste hasło: zapamiętane wcześniej. NTRIP wysyła hasło bez szyfrowania, więc nie używaj tego samego co gdzie indziej.')}</p>
      {/if}
      {#if problem || n.error}<p class="error" role="alert">{problem || n.error}</p>{/if}
    </form>
  </details>
{:else if receiver.on}
  <p class="hint">{T('W przeglądarce poprawki RTK musi odbierać sam odbiornik. Poprawki z serwera NTRIP przekazuje aplikacja na komputer i Androida.')}</p>
{/if}

<style>
  form {
    display: grid;
    gap: 10px;
  }
  form.card {
    padding: 12px;
  }
  details form {
    margin-top: 10px;
  }
  .two {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
    align-items: end;
    gap: 8px;
  }
  .chk {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.84rem;
  }
  .chk input {
    width: 18px;
    height: 18px;
    margin: 0;
    accent-color: var(--accent);
  }
  p {
    margin: 0;
  }
  summary {
    cursor: pointer;
    font-size: 0.88rem;
    font-weight: 600;
  }
</style>
