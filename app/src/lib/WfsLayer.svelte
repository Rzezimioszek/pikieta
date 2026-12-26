<script lang="ts">
  // Obiekty pobrane do edycji z usługi WFS: logowanie, wysłanie zmian i pobranie od nowa.
  import type { GmlLayer } from './gml.svelte'
  import Icon from './Icon.svelte'
  import { T } from './i18n'
  import { hasLogin, refreshFromService, sendToService, setLogin, wfst } from './wfst.svelte'

  let { layer }: { layer: GmlLayer } = $props()
  const o = $derived(layer.origin.wfs!)
  let user = $state('')
  let password = $state('')
  let logged = $state(false)
  $effect(() => void (logged = hasLogin(o.url)))
  function login() {
    setLogin(o.url, user.trim(), password)
    password = ''
    logged = hasLogin(o.url)
  }
</script>

<p class="hint">{T('Obiekty warstwy {0} z usługi {1}.', o.typeName, new URL(o.url).host)} {T('Do usługi trafiają same zmiany, w jednym zapytaniu i tylko, gdy nikt nie zmienił w międzyczasie tych samych obiektów.')}</p>
<div class="actions start">
  <button class="primary" disabled={!!wfst.busy} onclick={() => sendToService(layer)}><Icon name="upload" size={16} /> {wfst.busy || T('Wyślij zmiany')}</button>
  <button disabled={!!wfst.busy} onclick={() => refreshFromService(layer)}><Icon name="reload" size={16} /> {T('Pobierz od nowa')}</button>
</div>
<details>
  <summary>{T('Logowanie do usługi')}{logged ? `: ${T('włączone')}` : ''}</summary>
  <form
    onsubmit={(e) => {
      e.preventDefault()
      login()
    }}
  >
    <label>{T('Użytkownik')}<input bind:value={user} autocomplete="off" spellcheck="false" /></label>
    <label>{T('Hasło')}<input type="password" bind:value={password} autocomplete="off" /></label>
    <button>{user.trim() || !logged ? T('Użyj') : T('Wyloguj')}</button>
  </form>
  <p class="hint">{T('Program pamięta dane logowania tylko do zamknięcia i wysyła je wyłącznie do tego serwera.')}</p>
  {#if o.url.startsWith('http:')}<p class="error">{T('Adres usługi jest bez szyfrowania (http): hasło można podsłuchać.')}</p>{/if}
</details>

<style>
  p {
    margin: 0;
  }
  summary {
    cursor: pointer;
    font-size: 0.84rem;
  }
  details {
    margin-top: 6px;
  }
  form {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
    gap: 8px;
    align-items: end;
    margin: 6px 0;
  }
  label {
    display: grid;
    gap: 3px;
    min-width: 0;
    font-size: 0.8rem;
  }
  form button {
    padding: 6px 10px;
    font-size: 0.84rem;
  }
  input {
    width: 100%;
    min-width: 0;
    padding: 5px 8px;
  }
</style>
