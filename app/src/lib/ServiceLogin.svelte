<script lang="ts">
  // Logowanie do serwera usługi: przy sprawdzaniu adresu, w ustawieniach warstwy i przy edycji WFS.
  import { T } from './i18n'
  import { notify, ui } from './project.svelte'
  import { canRemember, forgetLogin, loginOf, originOf, setLogin } from './logins.svelte'

  interface Props {
    url: string
    /** Serwer zażądał logowania: formularz jest otwarty. */
    needed?: boolean
    onchange?: () => void
  }
  let { url, needed = false, onchange }: Props = $props()

  const login = $derived(loginOf(url))
  let user = $state('')
  let password = $state('')
  let remember = $state(true)

  /** Warstwy tego serwera trzeba pobrać od nowa, już z nowymi danymi. */
  function changed() {
    const origin = originOf(url)
    for (const s of ui.services) if (originOf(s.url) === origin) s.rev = (s.rev ?? 0) + 1
    onchange?.()
  }
  async function use() {
    const problem = await setLogin(url, user.trim(), password, remember)
    password = ''
    if (problem) notify(T('Hasła nie da się zapamiętać na tym komputerze ({0}). Logowanie działa do zamknięcia programu.', problem), 'error')
    changed()
  }
  async function out() {
    await forgetLogin(url)
    changed()
  }
</script>

<details open={needed || undefined}>
  <summary>{T('Logowanie do usługi')}{login ? `: ${login.user}` : ''}</summary>
  {#if login}
    <div class="row">
      <span>{login.saved ? T('Hasło jest w systemowym magazynie haseł.') : T('Hasło zostaje w pamięci do zamknięcia programu.')}</span>
      <button type="button" onclick={out}>{login.saved ? T('Wyloguj i usuń hasło') : T('Wyloguj')}</button>
    </div>
  {/if}
  {#if !login || needed}
    <form
      onsubmit={(e) => {
        e.preventDefault()
        void use()
      }}
    >
      <label>{T('Użytkownik')}<input required bind:value={user} autocomplete="off" spellcheck="false" /></label>
      <label>{T('Hasło')}<input type="password" bind:value={password} autocomplete="off" /></label>
      <button>{T('Zaloguj')}</button>
      {#if canRemember}<label class="keep"><input type="checkbox" bind:checked={remember} /> {T('Zapamiętaj w systemowym magazynie haseł')}</label>{/if}
    </form>
  {/if}
  <p>{T('Dane logowania trafiają wyłącznie do serwera {0}. Nie ma ich w pliku projektu ani na liście „Moje usługi”.', originOf(url).replace(/^https?:\/\//, ''))}</p>
  {#if url.trim().startsWith('http:')}<p class="error">{T('Adres usługi jest bez szyfrowania (http): hasło można podsłuchać.')}</p>{/if}
</details>

<style>
  summary {
    cursor: pointer;
    font-size: 0.84rem;
  }
  .row,
  form {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 8px;
    margin: 6px 0;
    font-size: 0.8rem;
  }
  .row {
    align-items: center;
  }
  label {
    display: grid;
    flex: 1 1 120px;
    gap: 3px;
    min-width: 0;
  }
  .keep {
    display: flex;
    flex: 1 1 100%;
    align-items: center;
    gap: 6px;
  }
  .keep input {
    width: auto;
  }
  button {
    padding: 6px 10px;
    font-size: 0.82rem;
  }
  input {
    width: 100%;
    min-width: 0;
    padding: 5px 8px;
  }
  p {
    margin: 4px 0;
    color: var(--ink-soft);
    font-size: 0.78rem;
  }
  p.error {
    color: var(--danger);
  }
</style>
