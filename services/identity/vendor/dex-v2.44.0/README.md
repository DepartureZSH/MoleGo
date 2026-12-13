# Dex API schema

Unmodified `api/v2/api.proto` from [Dex v2.44.0](https://github.com/dexidp/dex/tree/v2.44.0/api/v2), matching the pinned deployment image. Licensed under Apache 2.0; see `LICENSE` in this directory.

The account service uses mutual TLS and authorizes each owner or administrator action before calling this API. Dex itself does not provide application access control for its management API; see the [official API documentation](https://dexidp.io/docs/configuration/api/).
