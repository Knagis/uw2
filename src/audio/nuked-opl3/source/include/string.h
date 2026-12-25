/* Freestanding shim for the wasm32 build: opl3.c only needs memset (OPL3_Reset). Implemented in wasm_wrap.c. */
#pragma once
#include <stddef.h>
void *memset(void *dst, int c, size_t n);
void *memcpy(void *dst, const void *src, size_t n);
