# IV. Policy and Operational Insights Derived from Government Data

The findings below were computed with the DuckDB pipeline described in Section II from the Philippine Statistics Authority (PSA) palay and corn series [1], using annual figures for 1987–2025 and quarterly figures through Q3 2026. Each finding is paired with the agency decision it informs and checked against published evidence.

## A. Production Is Concentrated in a Few Provinces

In 2025, 12 provinces produced 51.2% of the country's 19.67 million metric tons (Mt) of palay, and Nueva Ecija (1.81 Mt), Isabela (1.51 Mt) and Pangasinan (1.21 Mt) alone produced 23.1%. Central Luzon, Cagayan Valley and Ilocos together supplied 43.3%. Corn is more concentrated still: Isabela and Bukidnon produced 26.3% of the 8.32 Mt national harvest, and six provinces produced 49.0%. Because of this, a disruption in one core province moves the national total. Damage to the Upper Pampanga River Integrated Irrigation System delayed planting on about 40,000 ha in Nueva Ecija and contributed to the 6.5% year-on-year fall in Q1 2026 palay output [1], [11]. The Department of Agriculture (DA) and the National Irrigation Administration (NIA) should therefore weight irrigation rehabilitation and the machinery and seed components of the Rice Competitiveness Enhancement Fund (RCEF) [7] by each province's share of national output and by its shortfall risk (Section IV-F), leaving equity goals to complementary LGU-level programs.

## B. Yield Gains Have Stalled and Diverged

National palay yield rose from 2.62 t/ha in 1987 to 4.00 t/ha in 2014 but only reached 4.14 t/ha in 2025, a gain of 0.14 t/ha in eleven years against 0.93 t/ha between 2000 and 2014. The plateau is in irrigated land: irrigated yield moved only from 4.43 to 4.47 t/ha over 2014–2025, even though the irrigated share of palay area grew from 56.9% in 1987 to 71.3% in 2025. Rainfed fields still yield 1.15 t/ha less than irrigated ones. Regional gains diverge sharply. Ilocos rose from 2.43 to 4.75 t/ha between 1987 and 2025, while SOCCSKSARGEN moved from 3.32 to 3.56 t/ha. Western Visayas, the fourth-largest producer with 7.6% of output, averaged 3.33 t/ha in 2021–2025 against 5.17 t/ha in Central Luzon. Yuan et al. [5] argue that narrowing the gap between actual and attainable yields is necessary for Southeast Asia to remain a major rice-producing region. Since adding irrigated area no longer lifts the national average by itself, the expanded RCEF allocation of PHP 30 billion per year [7] should prioritize certified seed, mechanization and extension in regions with large harvested area but low yields, namely Western Visayas, SOCCSKSARGEN, Bicol and Caraga, with regional yield by ecosystem used as the program's outcome indicator.

## C. Climate Shocks Appear First in Harvested Area

The share of provinces whose palay yield fell more than 5% below their own three-year average peaks in El Niño years: 39.7% in 1998, 26.3% in 2009, 25.6% in 2016 and 28.2% in 2024, against 1–4% in 2001–2006. National palay output fell 24.1% in 1998, 3.3% and 3.0% in 2009–2010, 4.3% and 2.9% in 2015–2016, and 4.8% in 2024. For corn, 46.3% of provinces were in shortfall in 2010. These results agree with Roberts et al. [2], who found that Niño-3.4 sea surface temperature anomalies explain about 29% of the variation in Luzon's dry-season rice production, mainly through area harvested, with a 1 °C anomaly reducing dry-season output by 13.7% in rainfed areas against 3.7% in irrigated areas. Stuecker et al. [3] confirm the influence of ENSO on rice production at the provincial scale, and Blanc and Strobl [4] estimate cumulative typhoon losses of up to 12.5 Mt since 2001, concentrated in the quarter of landfall. Because much of the loss is hectares that are never planted or harvested, drought response must act on planting decisions before the dry season through reservoir release schedules, early-maturing varieties and crop insurance enrollment, rather than through post-harvest relief alone.

## D. The Harvest Calendar Has Shifted

The fourth quarter's share of annual palay output fell from 50.5% in 1987 to 34.8% in 2025, while the third quarter's share rose from 8.1% to 19.1%. Harvests are now spread more evenly across the year, consistent with expanded irrigation and dry-season cropping. Corn's third-quarter peak likewise fell from 40.6% to 29.2%. Procurement and import schedules built around a single October–December main harvest no longer match supply. In 2026 the National Food Authority (NFA) targeted about 500,000 Mt of wet-season palay while the DA kept imports open through the harvest, with 3.5 Mt of rice arrivals recorded by early August [12]. Setting NFA buying windows and import arrival schedules from each region's quarterly harvest shares would reduce price pressure on farmers at harvest time.

## E. The 2026 Contraction Is Driven by Area, Not Yield

Palay output for Q1–Q3 2026 was 12.11 Mt, 5.6% below the 12.83 Mt of Q1–Q3 2025, while yield stayed flat at 4.21 against 4.22 t/ha. Third-quarter output fell 17.8% as harvested area fell 17.6% to 755,370 ha. Corn output for Q1–Q3 fell 8.6%, and unlike palay its Q3 yield also dropped, by 5.8%. The DA attributed the palay decline to smaller harvested area caused by high fertilizer and fuel costs, delayed planting, limited irrigation access and low farm-gate prices in the preceding season, and stated that El Niño alone does not explain it [10], [11]. This pattern is consistent with Briones [9], whose general equilibrium model of the Rice Tariffication Law (RA 11203) [6] predicts lower palay output and area harvested under liberalized trade, a channel the 2024 tariff cut from 35% to 15% under Executive Order 62 [8] may have strengthened. Since yields held, the main lever for the 2027 dry season is the decision to plant: input vouchers, production credit and timely NFA buying at the announced floor prices, rather than yield technology alone.

## F. Early Warning Is More Useful Than Point Forecasts

The shortfall classifier described in Section III flags provinces whose full-year yield will fall more than 5% below their three-year average, using only data available by the end of Q2. Over 788 palay province-years from 2016 to 2025, of which 16% were shortfalls, it reaches an AUC of 0.84 with a 90% bootstrap range of 0.78–0.88. At a threshold of 0.30 it catches 70 of 126 shortfalls at a 6% false-alarm rate, and 62% of its flags are real. Cost-sensitive decision theory sets the optimal threshold from the relative cost of each error rather than at a fixed 0.5 [13]; weighting a missed shortfall four times a false alarm gives a cheapest threshold of 0.24, which lowers total cost to 242 units against 504 units for flagging no province. Corn reaches an AUC of 0.86 at Q2 and 0.97 at Q3, although Q3 already covers most of the corn harvest and so leaves less lead time. By contrast, the production forecast, backtested on 1,440 forecasts one to ten years ahead across regional and national series, has a mean absolute percentage error of 18.7%, level with the 18.3% of a no-change forecast. The naive forecast is known to perform remarkably well on many economic time series and is the standard benchmark a model must beat [14]. The forecast's contribution is therefore its uncertainty rather than its point value: its 80% prediction intervals contained 89.7% of actual outcomes, and interval coverage is now evaluated alongside point accuracy in large forecasting competitions [15]. Agencies should therefore use the data as a ranked risk list with an alert threshold chosen from the cost curve, not as point production targets. This fits existing Philippine practice. The Philippine Rice Information System (PRiSM), run by PhilRice for the DA since 2018, already supplies satellite-based rice area, planting date and mid-season yield estimates to DA central and regional field offices [16], [17]. In 2024, a combined drought index in Isabela crossed its activation threshold in February and March, and government agencies and FAO released cash and agricultural inputs ahead of the drought peak forecast for April [18]. A mid-year shortfall list built on PSA data would add a province-level risk ranking to these systems, letting DA regional field offices and LGUs pre-position seed, fuel assistance and NFA procurement in flagged provinces one to two quarters before PSA releases full-year figures.

## G. Data Governance

Integrating the series exposed two issues that affect any agency reusing the data. Negros Occidental, Negros Oriental and Siquijor are published under both their former regions and the Negros Island Region, and Sulu under both Zamboanga Peninsula and BARMM, so naive summation double-counts them. In addition, BARMM provinces sum to less than the published BARMM total by 45,159 MT in 2023, 61,083 MT in 2024 and 62,659 MT in 2025. PSA should publish a province-to-region crosswalk keyed to Philippine Standard Geographic Code (PSGC) codes with effective dates, and document residual allocations, so that provincial figures reconcile with regional totals and boundary changes do not distort trend analysis.

## Summary of Recommendations

| Finding | Agency | Action |
|---|---|---|
| 12 provinces produce half of palay | DA, NIA | Weight RCEF and irrigation repair by output share and risk |
| Yield plateau since 2014; regional gaps | DA, PhilRice | Target seed and extension to large, low-yield regions |
| El Niño losses come through area | DA, NIA, PCIC | Act on planting before the dry season |
| Q4 share down from 50.5% to 34.8% | NFA, DA | Set buying and import windows by regional harvest calendar |
| 2026 drop is area-driven | DA, NFA | Planting incentives, credit, timely floor-price buying |
| Classifier AUC 0.84; forecast level with no-change | DA RFOs, LGUs | Use Q2 risk lists, not point targets |
| Dual listings, BARMM gap | PSA | Publish PSGC crosswalk with effective dates |

## References

[1] Philippine Statistics Authority, "Palay and Corn: Volume of Production in Metric Tons by Ecosystem/Croptype, Quarter, Semester, Region and Province, 1987-2026" and "Palay and Corn: Area Harvested in Hectares by Ecosystem/Croptype, Quarter, Semester, Region and Province, 1987-2026," PSA OpenSTAT. [Online]. Available: https://openstat.psa.gov.ph

[2] M. G. Roberts, D. Dawe, W. P. Falcon, and R. L. Naylor, "El Niño–Southern Oscillation impacts on rice production in Luzon, the Philippines," *J. Appl. Meteorol. Climatol.*, vol. 48, no. 8, pp. 1718–1724, Aug. 2009, doi: 10.1175/2008JAMC1628.1.

[3] M. F. Stuecker, M. Tigchelaar, and M. B. Kantar, "Climate variability impacts on rice production in the Philippines," *PLoS ONE*, vol. 13, no. 8, Art. no. e0201426, Aug. 2018, doi: 10.1371/journal.pone.0201426.

[4] E. Blanc and E. Strobl, "Assessing the impact of typhoons on rice production in the Philippines," *J. Appl. Meteorol. Climatol.*, vol. 55, no. 4, pp. 993–1007, Apr. 2016, doi: 10.1175/JAMC-D-15-0214.1.

[5] S. Yuan et al., "Southeast Asia must narrow down the yield gap to continue to be a major rice bowl," *Nature Food*, vol. 3, pp. 217–226, Mar. 2022, doi: 10.1038/s43016-022-00477-z.

[6] *An Act Liberalizing the Importation, Exportation and Trading of Rice*, Republic Act No. 11203, Feb. 14, 2019.

[7] Department of Agriculture, "New law extends RCEF until 2031, triples budget to boost rice industry modernization," DA Press Office, Dec. 9, 2024. [Online]. Available: https://www.da.gov.ph/new-law-extends-rcef-until-2031-triples-budget-to-boost-rice-industry-modernization/

[8] USDA Foreign Agricultural Service, "Philippines issued EO 62 modifying import duty rates," GAIN Rep. RP2024-0023, 2024. [Online]. Available: https://www.fas.usda.gov/data/philippines-philippines-issued-eo-62-modifying-import-duty-rates

[9] R. M. Briones, "Welfare impacts of rice tariffication," Philippine Institute for Development Studies, Quezon City, Discussion Paper DP 2019-16, Dec. 2019, doi: 10.62986/dp2019.16.

[10] V. A. Ferreras, "Palay production dips to 3.08 million MT in Q3 2026," *GMA News Online*, Nov. 4, 2026. [Online]. Available: https://www.gmanetwork.com/news/money/economy/1008283/palay-production-dips-to-3-08-million-mt-in-q3-2026/story/

[11] "DA: Palay harvest drops to lowest levels since 2019," *Philippine Daily Inquirer*, May 1, 2026. [Online]. Available: https://newsinfo.inquirer.net/2221408

[12] T. Cordero, "DA warns of lower Q3 palay harvest amid El Niño threat," *GMA News Online*, Aug. 5, 2026. [Online]. Available: https://www.gmanetwork.com/news/money/economy/997429/da-warns-of-lower-q3-palay-harvest-amid-el-ni-o-threat/story/

[13] C. Elkan, "The foundations of cost-sensitive learning," in *Proc. 17th Int. Joint Conf. Artif. Intell. (IJCAI)*, 2001, pp. 973–977.

[14] R. J. Hyndman and G. Athanasopoulos, *Forecasting: Principles and Practice*, 3rd ed. Melbourne, Australia: OTexts, 2021. [Online]. Available: https://otexts.com/fpp3/

[15] S. Makridakis, E. Spiliotis, and V. Assimakopoulos, "The M4 Competition: 100,000 time series and 61 forecasting methods," *Int. J. Forecast.*, vol. 36, no. 1, pp. 54–74, 2020, doi: 10.1016/j.ijforecast.2019.04.014.

[16] M. Mabalay et al., "The Philippine rice information system (PRiSM): An operational monitoring and information system on rice," in *Remote Sensing of Agriculture and Land Cover/Land Use Changes in South and Southeast Asian Countries*. Cham, Switzerland: Springer, 2022, pp. 133–150, doi: 10.1007/978-3-030-92365-5_7.

[17] CGIAR, "Satellite rice monitoring: The Philippine Rice Information System (PRiSM)," Jul. 21, 2021. [Online]. Available: https://www.cgiar.org/innovations/satellite-rice-monitoring-the-philippine-rice-information-system-prism/

[18] Food and Agriculture Organization of the United Nations, "Scaling up anticipatory action across Southeast Asia: April 2024," FAO, Bangkok, Thailand, Doc. CD0341EN, 2024. [Online]. Available: https://www.fao.org/3/cd0341en/cd0341en.pdf
