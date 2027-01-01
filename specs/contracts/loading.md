# Загрузка и владение

## LOAD-001 Регистрация

Регистрация не запускает ввод-вывод. Конфликт по ID вызывает ошибку и сохраняет исходные метаданные и состояние. Разные ID могут указывать на один URL.

Автотест [conflicting IDs throw without overwriting the original asset or state](../../packages/tests/asset-registry/registry.test.mjs)

Автотест [different IDs may share a URL and resource types can be custom](../../packages/tests/asset-registry/registry.test.mjs)

Автотест [registration is lazy; load shares a Promise and caches without taking ownership](../../packages/tests/asset-loader/loader.test.mjs)

## LOAD-002 Совместная загрузка

Для одного ID и общего реестра параллельные запросы используют одну загрузку. load заполняет кэш без владения. Каждый успешный acquire добавляет одну ссылку.

Автотест [loaders sharing a registry reuse I/O and existing reference counts](../../packages/tests/asset-loader/loader.test.mjs)

Автотест [concurrent successful acquisitions create one reference each and release preserves cache](../../packages/tests/asset-loader/loader.test.mjs)

Автотест [registration is lazy; load shares a Promise and caches without taking ownership](../../packages/tests/asset-loader/loader.test.mjs)

## LOAD-003 Ошибка и повтор

Все ожидающие получают ошибку общей загрузки. Счётчик не растёт. Следующий запрос повторяет загрузку. Неизвестный ID отклоняется до обращения к адаптеру.

Автотест [one shared failure rejects every consumer without references and next request retries](../../packages/tests/asset-loader/loader.test.mjs)

Автотест [unknown IDs reject without starting I/O](../../packages/tests/asset-loader/loader.test.mjs)

## LOAD-004 Освобождение

Каждый владелец освобождает одну ссылку через release. Лишнее освобождение вызывает ошибку без изменения состояния. Пока есть владельцы, удалить запись нельзя даже через реестр.

Автотест [multiple consumers acquire and release a loaded asset independently](../../packages/tests/reference-counting/reference-counting.test.mjs)

Автотест [invalid reference operations throw without modifying the registry](../../packages/tests/reference-counting/reference-counting.test.mjs)

Автотест [direct registry removal is protected and multiple managers share counts](../../packages/tests/reference-counting/reference-counting.test.mjs)

## LOAD-005 Откат этапов

При обязательной ошибке loadStartupAssets дожидается поздних результатов этапа и освобождает все приобретения текущего запуска. Ссылки прежних владельцев сохраняются.

Автотест [a failed stage releases late successes and preserves the previous owner](../../packages/tests/asset-loader/plan.test.mjs)

## LOAD-006 Необязательные ресурсы

Ошибка необязательного ресурса попадает в отчёт. Если фоновая загрузка совпадает с текущим acquire, оба запроса используют одну операцию.

Автотест [optional errors are reported and background work shares an in-flight acquisition](../../packages/tests/asset-loader/plan.test.mjs)

## LOAD-007 Модели PixiJS 3D

Модель регистрируется с типом model и ID с расширением .glb. Два приобретения одного ID используют общий источник сцены. Полная выгрузка возможна после освобождения обеих ссылок. Геометрия не входит в бюджет текстур.

Автотест [model acquisitions share a prefab until the final release](../../scripts/models.test.mjs)
