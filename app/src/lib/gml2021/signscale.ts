// Do jakiej skali obiekt ma pełny znak; osobno, bo mapa pyta o to przed pobraniem kodu znaków.
const set = (s: string) => new Set(s.split(' '))
const AT_5000 = set('EGJE EGOE EGDE EGUG EGKK EGBU SUWR SUWH SUKN SUEA SUGN SUTW OTBU OTBB OTDK OTDO OTDC OTDZ OTDS OTKM OTKW OTKE OTSB OTSW OTWP OTWS OTWW OTWG OTWZ')
const AT_2000 = set('SUWP SUKP SUKM SUEP SUEM SUGP SUCP SUTP SULL OTDW OTDP OTKJ OTZZ OTZK OTZC')
/** Największa skala arkusza, w której znak należy do treści mapy (wykazy kodów, kolumny „Widoczność w skali”). */
export const lastSheet = (code: string) => (AT_5000.has(code) ? 5000 : AT_2000.has(code) ? 2000 : 1000)
/** Mianownik skali widoku, od którego dalej nie ma już arkusza `sheet`. */
export const SHEET_END = { 500: 750, 1000: 1500, 2000: 3500, 5000: 7500 } as const
