<script lang="ts">
  // Pytanie o kartę graficzną przy pierwszym uruchomieniu w przeglądarce.
  import { allowGpu, gpu, softwareGpu } from './gpu.svelte'
  import { T } from './i18n'
</script>

<div class="ask" role="region" aria-labelledby="gpu-ask">
  <h2 id="gpu-ask">{T('Czy używać karty graficznej?')}</h2>
  <p>{T('Mapa z wieloma obiektami działa wtedy dużo szybciej. Bez zgody warstwy z usług rysuje procesor i mieści się na nich mniej obiektów.')}</p>
  <p class="name">{softwareGpu ? T('Przeglądarka nie udostępnia teraz karty (przyspieszenie sprzętowe jest wyłączone).') : gpu.name}</p>
  <div class="actions">
    <button onclick={() => allowGpu(false)}>{T('Nie używaj')}</button>
    <button class="primary" onclick={() => allowGpu(true)}>{T('Używaj karty')}</button>
  </div>
  <p class="hint">{T('Wybór zmienisz w Projekt → Wygląd.')}</p>
</div>

<style>
  .ask {
    position: fixed;
    z-index: 60;
    left: 50%;
    bottom: 24px;
    translate: -50% 0;
    width: min(420px, calc(100vw - 24px));
    box-sizing: border-box;
    padding: 14px 16px;
    border: 1px solid var(--field-edge);
    border-radius: 18px;
    background: var(--menu-bg);
    color: var(--ink);
    box-shadow: 0 8px 28px var(--glass-shadow);
  }
  h2 {
    margin: 0 0 6px;
    font-size: 1rem;
  }
  p {
    margin: 0 0 8px;
    font-size: 0.88rem;
  }
  .name,
  .hint {
    color: var(--ink-soft);
    font-size: 0.8rem;
    overflow-wrap: anywhere;
  }
  .hint {
    margin: 8px 0 0;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
