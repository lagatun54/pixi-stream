# Бюджет текстур и диагностика

## MEM-001 Единица учёта

Общий TextureSource учитывается один раз по физическим размерам. RGBA8 размером 1024 × 1024 без mipmaps занимает 4 МиБ. Для KTX учитываются все сжатые уровни.

Автотест [RGBA8 1024×1024 without mipmaps is 4 MiB](../../packages/tests/gpu-texture-budget/budget.test.mjs)

Автотест [PixiJS textures use physical source dimensions and shared source identity](../../packages/tests/gpu-texture-budget/budget.test.mjs)

Автотест [Pixi KTX loads once, counts all compressed levels and evicts on last release](../../packages/tests/asset-loader/ktx.test.mjs)

## MEM-002 Лимит и порядок

При равенстве лимиту превышения нет. Выше лимита менеджер выбирает свободные текстуры по давности последнего приобретения независимо от порядка release. Активные ресурсы могут временно превышать лимит.

Автотест [budget is exceeded only above its limit](../../packages/tests/gpu-texture-budget/budget.test.mjs)

Автотест [LRU uses the latest acquisition, independent of release order and clock ties](../../packages/tests/asset-loader/memory.test.mjs)

Автотест [last release schedules asynchronous cleanup; active resources may exceed the limit](../../packages/tests/asset-loader/memory.test.mjs)

## MEM-003 Защита источника

Владение через любой псевдоним защищает общий источник. Ожидающий acquire защищён от автоматического вытеснения. Повторное приобретение до отложенной очистки отменяет выбор кандидата.

Автотест [shared TextureSource is counted once, protected by every alias, and fully invalidated](../../packages/tests/asset-loader/memory.test.mjs)

Автотест [a new load automatically evicts an old idle resource and protects pending acquire](../../packages/tests/asset-loader/memory.test.mjs)

Автотест [acquire before scheduled cleanup removes the resource from candidates](../../packages/tests/asset-loader/memory.test.mjs)

## MEM-004 Ошибка выгрузки

Если выгрузка кандидата не удалась, его учёт сохраняется для повторной попытки. Очистка остальных кандидатов продолжается.

Автотест [failed candidate preserves statistics, other candidates are collected and failure can be retried](../../packages/tests/asset-loader/memory.test.mjs)

## MEM-005 Выгрузка из GPU

После выгрузки только из GPU кэшированная текстура доступна следующему acquire без повторной загрузки.

Автотест [GPU-only eviction preserves cached texture storage and subsequent acquire does not reload](../../packages/tests/gpu-texture-budget/pixi.test.mjs)

## MEM-006 Диагностика

Чтение статистики не меняет владение и не запускает очистку. Ожидающие запросы не считаются утечками. Проверка длительности владения не освобождает ресурсы.

Автотест [diagnostic reads neither collect idle excess nor change ownership or emit budget events](../../packages/tests/asset-loader/diagnostics.test.mjs)

Автотест [pending acquisitions do not count as active references or potential leaks](../../packages/tests/asset-loader/diagnostics.test.mjs)

Автотест [leaks use uninterrupted ownership, exact threshold, zero clock, and never release resources](../../packages/tests/asset-loader/diagnostics.test.mjs)
