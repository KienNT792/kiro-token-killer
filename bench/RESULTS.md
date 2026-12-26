# Results of 1.0.0-rc.1

Measured on 26 December 2026 on `windows-latest` with Node.js 24 and JDK 17: [workflow run](https://github.com/KienNT792/kiro-token-killer/actions/runs/51954924400).

| Measure | 0.7.0 | 1.0.0-rc.1 | 1.0.0-rc.1 `mask-only` |
|---|---|---|---|
| Cases without a defect | 41 of 43 | 43 of 43 | 43 of 43 |
| Everything needed is in the first output | 34 of 43 | 39 of 43 | 43 of 43 |
| Tokens, all cases (characters / 4) | 1,416,641 -> 44,638 | 1,416,609 -> 53,548 | 1,416,641 -> 1,404,933 |
| Median reduction per case | 80% | 60% | 0% |
| Added time per command | 64 to 95 ms | 71 to 94 ms | 62 to 94 ms |

Read these numbers with care:

- They show that nothing needed is lost. They do not show lower costs. For that, run the A/B measurement in Kiro.
- A few very large outputs dominate the total: one `pytest` run and one `git show` have half of all tokens. The median is the better number.
- The cases were chosen and the faults were injected by the author of `ktk`, and several filter defects were found and fixed with the same cases. Other projects can still show new defects.
- Four cases need more calls: two searches with more than 400 lines, a commit with 28,000 lines, and `pytest` with 164 failures.

## Cases of 1.0.0-rc.1

| Project | Case | Tokens | Change | Extra calls |
|---|---|---|---|---|
| spring-petclinic | mvn test passes | 2018 -> 132 | -93% | 0 |
| spring-petclinic | mvn full test log | 21400 -> 132 | -99% | 0 |
| spring-petclinic | mvn compile error | 2048 -> 213 | -90% | 0 |
| spring-petclinic | mvn compile errors in three files | 2604 -> 486 | -81% | 0 |
| spring-petclinic | mvn assertion failure | 2391 -> 355 | -85% | 0 |
| spring-petclinic | mvn Spring context failure | 87468 -> 822 | -99% | 0 |
| spring-petclinic | mvn wrong database script | 85749 -> 1213 | -99% | 0 |
| spring-petclinic | mvn unknown dependency | 238 -> 238 | 0% | 0 |
| spring-petclinic | mvn dependency:tree | 3046 -> 3046 | 0% | 0 |
| spring-petclinic | gradle test passes | 6047 -> 134 | -98% | 0 |
| spring-petclinic | gradle compile error | 247 -> 247 | 0% | 0 |
| spring-petclinic | gradle assertion failure | 6137 -> 303 | -95% | 0 |
| spring-petclinic | git diff | 305 -> 305 | 0% | 0 |
| spring-petclinic | git show of a very large commit | 283151 -> 4876 | -98% | 71 |
| spring-petclinic | git show file | 3764 -> 3764 | 0% | 0 |
| spring-petclinic | git status | 70 -> 28 | -60% | 0 |
| spring-petclinic | type a source file | 1671 -> 1671 | 0% | 0 |
| spring-petclinic | findstr | 13721 -> 2688 | -80% | 0 |
| spring-petclinic | grep | 337 -> 337 | 0% | 0 |
| spring-petclinic | dir | 34643 -> 363 | -99% | 0 |
| spring-petclinic | planted secrets | 24 -> 37 | 54% | 0 |
| jsoup | mvn 100 percent of one package | 1197 -> 27 | -98% | 0 |
| jsoup | mvn few failures | 2282 -> 689 | -70% | 0 |
| jsoup | mvn many failures | 145728 -> 3784 | -97% | 0 |
| jsoup | findstr with many matches | 106871 -> 6605 | -94% | 9 |
| click | pytest run | 114 -> 114 | 0% | 0 |
| click | pytest verbose | 16788 -> 63 | -100% | 0 |
| click | pytest one failure | 456892 -> 1110 | -100% | 0 |
| click | pytest many failures | 92843 -> 3978 | -96% | 24 |
| click | pytest import error | 136 -> 136 | 0% | 0 |
| click | ruff | 319 -> 319 | 0% | 0 |
| click | pip install | 353 -> 353 | 0% | 0 |
| click | grep with many matches | 9984 -> 7031 | -30% | 1 |
| luxon | jest one file | 220 -> 226 | 3% | 0 |
| luxon | jest failure | 457 -> 237 | -48% | 0 |
| luxon | npm test with coverage | 16613 -> 2713 | -84% | 0 |
| luxon | npm ci | 175 -> 175 | 0% | 0 |
| spring-petclinic-angular | ng build | 119 -> 118 | -1% | 0 |
| spring-petclinic-angular | ng build type error | 1245 -> 1250 | 0% | 0 |
| spring-petclinic-angular | ng build template error | 170 -> 169 | -1% | 0 |
| spring-petclinic-angular | ng test failure | 6033 -> 2070 | -66% | 0 |
| spring-petclinic-angular | ng lint | 76 -> 76 | 0% | 0 |
| spring-petclinic-angular | tsc | 915 -> 915 | 0% | 0 |
