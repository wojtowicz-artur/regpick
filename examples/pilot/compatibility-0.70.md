# Pilotaż Regpick 0.70.0 w trzech aplikacjach

15 grudnia 2026 r. · macOS arm64 · publiczny pakiet npm `regpick@0.70.0`

We wszystkich trzech aplikacjach aktualizacja istniejącego przycisku zachowała lokalną zmianę. Każda aplikacja przeszła kontrolę typów i build produkcyjny przed aktualizacją oraz po niej. Importowany arkusz tokenów w aplikacji Next.js wymaga osobnego rozwiązania.

## Zakres i wyniki

| Aplikacja | Node do budowania | TypeScript i build przed i po | Testy przed i po |
| --- | --- | --- | --- |
| A · TanStack Start, Vite, alias `#/` | 24.22.3 | OK | 887/887 w obu przebiegach |
| B · React, Vite, referencje projektów TS | 24.22.3 | OK | Brak skryptu testowego |
| C · Next.js App Router, Payload, RSC | 26.15.0 | OK, w tym limity rozmiaru pakietów | 466/466 Node i 142/142 Vitest w obu przebiegach |

Wykorzystano izolowane kopie śledzonych plików i lokalnie zainstalowanych zależności. W aplikacji C pierwsza próba na Node 24 dała 61 błędów w obu zestawach testów Node. Do oceny użyto wersji z `.nvmrc` i dwóch świeżych buildów `build:production`. Kompilacja w piaskownicy zatrzymała się na etapie Turbopack. Udane buildy wykonano z dostępem do sieci i testową konfiguracją bez danych produkcyjnych.

Źródłem zmian był kontrolowany rejestr lokalny. Instalowano dodatkowy komponent, a w istniejącym `Button` dopisano atrybut JSX po stronie aplikacji oraz eksport stałej po stronie rejestru. W świeżym klonie z pustą pamięcią podręczną identyfikator planu pozostał taki sam. Po zatwierdzeniu zmieniły się przycisk, lockfile Regpick i jeden przenośny oryginał. Powtórzenie kontroli nie wykazało zmian.

| Próba | Wynik |
| --- | --- |
| Przejęcie zmodyfikowanego pliku z potwierdzeniem Git | 3/3 |
| Odrzucenie planu po kolejnej edycji | 3/3 |
| Scalenie niezależnych zmian | 3/3 |
| Wykrycie konfliktu w tym samym wierszu, kod 2 | 3/3 |
| Usunięcie pliku próbnego i zachowanie dostosowanego przycisku | 3/3 |
| Wspólna właściwość JSON do usunięcia ostatniego właściciela | 3/3 |
| Wykrycie niezgodnego wymagania React 17 przy zadeklarowanym React 19 | 3/3 |
| Odtworzenie arkusza CSS bajt w bajt po usunięciu obu właścicieli | A i B, w C zapis zablokowany przed instalacją |

### Pojedyncze pomiary CLI

Czas w milisekundach obejmuje start procesu Node 24.22.3. Próby uruchomiono współbieżnie. Wyniki służą do kontroli przebiegu, nie wyznaczają progów wydajności.

| Aplikacja | Instalacja próbna | Przejęcie z Git | Podgląd w klonie | Zatwierdzona aktualizacja |
| --- | ---: | ---: | ---: | ---: |
| A | 216 | 233 | 151 | 228 |
| B | 206 | 247 | 156 | 247 |
| C | 201 | 219 | 147 | 206 |

## Dwa przypadki do dalszej pracy

1. **Importowane tokeny.** W C arkusz wskazany w `components.json` zawiera importy. Osobny plik definiuje zmienne w grupie selektorów obejmującej `:root` i motyw. Regpick odmówił zapisu i pozostawił arkusz bez zmian. Instalacja bez tokenów powiodła się. W kolejnym teście warto osobno sprawdzić import i grupowanie selektorów. Priorytetem jest komunikat wskazujący arkusz i wymagany zakres, bez automatycznego wyboru motywu.
2. **Odzyskiwanie.** W każdej aplikacji przerwano proces tuż po zastąpieniu przycisku. Uruchomienie `init --yes` przez dowiązanie do projektu przywróciło poprzednią treść komponentu i lockfile bajt w bajt oraz usunęło dziennik. Oprócz konfiguracji utworzonej przez `init` pozostał jeden nieśledzony plik w `.regpick/bases` z przerwanej aktualizacji. Warto rozróżnić w diagnostyce pliki używane przez lockfile, historię Git i oczekujące operacje przed rozważeniem ich usuwania.

## Powtarzanie

[Skrypt pilotażowy](checkout.mjs) odtwarza część dotyczącą Git, scalania i ochrony zmian. [Instrukcja](README.md#pilotaż-aktualizacji-istniejącego-przycisku-shadcn) opisuje wymagany układ plików. Pełne buildy, testy aplikacji, scenariusze zasobów i symulację awarii przeprowadzono oddzielnie. Nie testowano wdrożenia na produkcję, zdalnego prywatnego rejestru, instalacji zależności z sieci w aplikacjach ani interakcji niezależnych użytkowników.

## Dodatkowa próba pnpm i prywatnego źródła HTTP

W kopiach monorepo Persist z commitu `3654ae5` sprawdzono aplikację React `useStorageState` i dwie powiązane biblioteki. Instalacja użyła zamrożonego `pnpm-lock.yaml` bez skryptów instalacyjnych. Użyto Node 24.22.3 zamiast ustawienia 24.14.1 z lokalnego pliku `.npmrc`. Bazową instalację wykonano na pnpm 10.34.9, a buildy oraz instalację w drugiej kopii na przypiętym pnpm 10.33.2.

Próbę wykonano na publicznym 0.70.0 i powtórzono na kodzie przygotowywanym do 0.71.0. Zaufana wtyczka `defineSource` ładowała katalog z lokalnego serwera HTTP na `127.0.0.1` i przekazywała jednorazowy token w nagłówku. Wtyczka samodzielnie obsługiwała uwierzytelnianie. Nie używano poświadczeń firmowych ani zewnętrznej usługi.

1. Przy nieprawidłowym tokenie serwer zwrócił 401, a CLI zakończył instalację kodem 1 bez utworzenia komponentu lub lockfile Regpick.
2. Przy poprawnym tokenie zainstalowano komponent z przenośnym oryginałem i dodano go do widoku aplikacji. Lokalna zmiana etykiety przetrwała zatwierdzoną aktualizację wersji w JSX. Kolejna kontrola zwróciła kod 0.
3. Manifest aplikacji i lockfile pnpm pozostały identyczne bajt w bajt. W wyjściu CLI i lockfile Regpick nie znaleziono testowego tokenu.
4. Build obu bibliotek, build Vite oraz TypeScript aplikacji przeszły przed zmianami i po aktualizacji. Obie wersje Regpick dały ten sam wynik buildu Vite.
5. Lokalny `doctor --bases` wykazał jedną poprawną bazę oraz jeden dodatkowy plik po zmianie wersji. Brak Git HEAD w rozpakowanym archiwum został oznaczony jako brak danych.
