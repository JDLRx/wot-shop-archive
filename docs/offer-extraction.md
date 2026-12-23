# Offer extraction

For missing vehicles, trace `isCandidateOfferArticle`, `parseOfferArticleHtml` and `matchCandidateTanks` in `src/lib/rss-parser.ts`. Check the first stage that loses the vehicle with a small HTML fixture in `tests/rss-parser.test.ts`.

For incorrect prices, start with `verifyOffersWithAi` and `tests/ai-verifier.test.ts`. The parser interfaces describe the input. Check standalone prices against deluxe bundles in both orders. Mocked Gemini responses exercise post-processing and cannot establish live model accuracy.

For false positives, exercise `heuristicVerifyOffers` separately. Compare a cosmetic-only offer with a vehicle bundle. Trace missing credentials and provider failure separately through the runner before changing retry behavior.
