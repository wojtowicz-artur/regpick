# Czy Regpick skraca przegląd aktualizacji?

Zestaw służy do pilotażu w trzech zespołach. Każdy odtwarza dziesięć zmian w swoim projekcie. Mierzymy czas od otwarcia zadania do zweryfikowania poprawnej aktualizacji. Pomiar obejmuje analizę konfliktów i ręczne poprawki.

## Próba lokalna na dwóch aplikacjach

W wersji rozwojowej możesz przed pilotażem przećwiczyć zmianę wersji wtyczki. Uruchom polecenia w katalogu głównym repozytorium z Node.js 24.

```bash
npm ci
npm run build
node examples/pilot/plugin-review.mjs
```

Skrypt tworzy dwie tymczasowe kopie przykładowego projektu. W obu zmienia promień z 8 na 12. Tylko w aplikacji `admin` aktualizuje też wtyczkę `acme:radius`. Porównaj wersje widoczne w wynikach `update --explain`. Skrypt sprawdza, czy poprzedni plan nadal działa w `web`, czy `admin` wymaga nowego planu i czy oba projekty po aktualizacji są zgodne z rejestrem. Na koniec usuwa kopie.

To ćwiczenie wykorzystuje dane testowe i funkcje spoza wydania npm 0.44.0. Pomiń je przy obliczaniu wyników zespołów. W danej serii pomiarów używaj jednej wersji Regpick.

## Przygotowanie

1. Wybierz po dziesięć historycznych zmian przed rozpoczęciem pomiaru. Uwzględnij zwykłą aktualizację, lokalne zmiany w innym i tym samym wierszu, zmianę liczby plików, zależności oraz brak oryginału.
2. Dla każdej zmiany przygotuj dwie kopie identycznego projektu, tę samą wersję rejestru i te same kryteria akceptacji. Zapisz oczekiwane pliki, zależności, zmiany globalne i lokalne poprawki, które muszą przetrwać. Użyj danych testowych.
3. Zainstaluj [Regpick 0.44.0](https://github.com/akariworks-dev/regpick/releases/tag/v0.44.0) i ustaloną wersję shadcn. Zanotuj poza formularzem ich wersje i rewizje. Startuj z tak samo przygotowanymi zależnościami i cache. Zmierz osobno czas pierwszego wdrożenia Regpick.
4. Wygeneruj pusty formularz w wybranym prywatnym katalogu. Zastąp ścieżkę w obu poleceniach. Nie uruchamiaj ponownie pierwszego polecenia na wypełnionym pliku.

```bash
node examples/pilot/measure.mjs --template > ../regpick-pilot.json
node examples/pilot/measure.mjs ../regpick-pilot.json
```

Skrypt działa lokalnie i nie korzysta z sieci. Formularz ma wyłącznie wyniki prób. Nie wpisuj nazw zespołów, ścieżek, kodu, adresów rejestrów ani danych dostępowych. Razem z zespołami ustal zasady udostępniania podsumowania.

## Przebieg próby

- **shadcn z Gitem**. Zacznij od `shadcn add <item> --diff`. Porównaj zmianę, zachowaj własne poprawki i sprawdź wynik w Git.
- **Regpick**. Na początku wdrożenia użyj `track` z wiarygodnym oryginałem. W każdej próbie przejrzyj `update --merge --diff`. Zastosuj zaakceptowany plan lub rozwiąż konflikt ręcznie. Powtórz kontrolę.
- **W obu kopiach** sprawdź identyczny zestaw asercji, rezultat kompilacji, działanie komponentu i końcowy diff. Jeśli narzędzie bezpiecznie zatrzymuje zapis, dolicz czas dokończenia pracy ręcznie. Jeśli zespół nie może dokończyć próby, zachowaj ją jako zablokowaną. Nie zastępuj jej łatwiejszą.

Pole `first` wskazuje kolejność prób, po pięć z każdym narzędziem jako pierwszym. W miarę możliwości użyj różnych recenzentów lub oddziel próby w czasie.

## Wypełnienie formularza

Zostaw `null` w każdym niezmierzonym polu. Wartość `0` oznacza zmierzone zero. Nieznane wyniki nie potwierdzają sukcesu.

| Pole | Co zapisać |
| --- | --- |
| `setupSeconds` | Czas pierwszej konfiguracji i weryfikacji oryginałów w sekundach dla zespołu. |
| `returned` | Czy zespół użył Regpick ponownie przy kolejnym rzeczywistym wydaniu. Do tego czasu zostaw `null`. |
| `completed` | `true`, jeśli obie metody doprowadziły do poprawnego wyniku. W przeciwnym razie `false`. |
| `shadcnSeconds`, `regpickSeconds` | Czas do akceptacji w pełnych sekundach, minimum jedna sekunda. |
| `unexpectedWrites` | Liczba niezamierzonych zapisów przez Regpick, w tym zapisów podczas podglądu i utraconych lokalnych zmian. |
| `missedOperations` | Liczba wymaganych operacji, których Regpick nie zastosował ani nie zgłosił jako nieobsługiwane. |
| `suggestion` | Wynik oceny sugestii JSX. Użyj `none`, `accepted`, `edited` albo `rejected`. |

## Decyzja po pilotażu

Proponowany próg to spadek mediany czasu o co najmniej 30%, brak niezamierzonych zapisów i powrót przynajmniej dwóch zespołów. Spadek liczymy jako `100 × (1 − mediana Regpick / mediana shadcn)` dla wszystkich 30 ukończonych par. Pierwsze wdrożenie raportujemy oddzielnie. Taki pilotaż sprawdza użyteczność w badanych projektach. Nie dowodzi takiej samej oszczędności w innych zespołach.

W podsumowaniu pola `writeChecks` i `operationChecks` pokazują, w ilu próbach sprawdzono zapisy i wymagane operacje. Kalkulator pokazuje pierwszy wykryty problem od razu. Dopóki brakuje pomiarów, pola bez wykrytych problemów zawierają `null`. Wartość `0` pojawia się po zakończeniu wszystkich kontroli.

- `stop` oznacza niezamierzony zapis. Przerwij próbę i odtwórz problem w odizolowanej kopii.
- `review` wymaga analizy zablokowanych prób lub pominiętych operacji.
- `incomplete` oznacza brak pomiarów albo informacji o powrocie.
- `target_met` i `target_missed` dotyczą kompletu pomiarów bez blokad.

Sprawdzenie obliczeń na danych syntetycznych wykonasz przez `node examples/pilot/check.mjs`. Do oceny ryzyka przed wydaniem służy osobny [raport CI](../ci/README.md).
