# Librerías de terceros

Copias sin modificar, incluidas en el repositorio para que el tablero funcione sin depender de CDNs (redes corporativas, sin internet).

| Archivo | Librería | Versión | Licencia |
|---|---|---|---|
| `chart.umd.js` | [Chart.js](https://www.chartjs.org/) | 4.4.1 | MIT |
| `papaparse.min.js` | [PapaParse](https://www.papaparse.com/) | 5.4.1 | MIT |
| `xlsx.full.min.js` | [SheetJS Community Edition](https://sheetjs.com/) | 0.18.5 | Apache-2.0 |
| `fonts/barlow-*.woff2` | [Barlow y Barlow Semi Condensed](https://github.com/jpt/barlow) (vía Fontsource, latin) | 5.3.0 | SIL OFL 1.1 (`fonts/OFL-Barlow.txt`) |

Para actualizar una librería: reemplazá el archivo, actualizá esta tabla y corré `npm test` y `npm run test:e2e`.
