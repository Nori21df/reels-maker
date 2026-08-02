# AI providers

All AI work enters through `AIRouter`. Adapters register capabilities and metadata; direct provider SDK calls from business logic are prohibited. Phase 0 ships deterministic mocks plus routing, retries, fallbacks, quota rejection, circuit breaking, and usage recording. Real adapters begin in Phase 2.

