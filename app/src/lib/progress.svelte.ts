// Stan jednego pobierania: ile już przyszło, ile zostało i od kiedy trwa. Pokazuje go `Transfer.svelte`.

export class Transfer {
  /** Chwila rozpoczęcia (ms od epoki); 0, gdy nic nie trwa. */
  started = $state(0)
  /** Odebrane bajty bieżącej odpowiedzi; `null`, dopóki serwer nie zaczął odpowiadać. */
  got = $state<number | null>(null)
  /** Rozmiar odpowiedzi, gdy serwer go podał. */
  total = $state<number | null>(null)
  /** Postęp liczony obiektami (usługi stronicowane); `of` jest puste, gdy serwer nie podał liczby. */
  items = $state<{ done: number; of: number | null } | null>(null)
  /** Bajty zakończonych odpowiedzi (kolejne strony). */
  before = $state(0)

  start() {
    this.started = Date.now()
    this.got = this.total = this.items = null
    this.before = 0
  }
  stop() {
    this.started = 0
  }
  /** Do `onprogress` zapytania. Kolejna odpowiedź zaczyna się od zera, więc poprzednia przechodzi do sumy. */
  receive = (got: number, total: number | null) => {
    if (got === 0) this.before += this.got ?? 0
    this.got = got
    this.total = total
  }
}
