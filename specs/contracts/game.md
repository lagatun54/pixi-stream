# Brick Quest

## GAME-001 Запуск

После готовности каталогов и рендерера игра последовательно загружает основные текстуры, звуки и декорации. До завершения запуска управление заблокировано.

Автотест [startup waits for catalogs and renderer, then loads core textures, sounds, and scenery in order](../../scripts/game-flow.test.mjs)

Автотест [gameplay waits for startup and pauses for one optional load at a time](../../scripts/game-flow.test.mjs)

## GAME-002 Сбой запуска

Ошибка обязательного звука освобождает уже приобретённые текстуры и отменяет этап декораций. При обязательной ошибке игра остаётся остановленной в состоянии failed.

Автотест [failed required audio releases previously acquired textures and skips scenery](../../scripts/game-flow.test.mjs)

Автотест [a required startup failure keeps gameplay stopped](../../scripts/game-flow.test.mjs)

## GAME-003 Прогресс

При старте игра сообщает отдельно количество готовых и общее количество текстур и звуков. Запрос отдельного ресурса не показывает счётчики запуска.

Автотест [startup reports separate asset counts and optional loads clear them](../../scripts/game-flow.test.mjs)

## GAME-004 Фоновая очередь

Цвета загружаются по одному. Ошибка одного цвета не останавливает очередь.

Автотест [background colors load one at a time and continue after a failure](../../scripts/game-flow.test.mjs)

## GAME-005 Действие игрока

Во время загрузки по запросу игра приостанавливается и отклоняет параллельное действие. После успеха или ошибки управление возвращается.

Автотест [gameplay waits for startup and pauses for one optional load at a time](../../scripts/game-flow.test.mjs)

Автотест [startup reports separate asset counts and optional loads clear them](../../scripts/game-flow.test.mjs)

## GAME-006 Повторное использование

Добавление кирпича с уже загруженной текстурой не увеличивает объём памяти её источника.

Вручную — Запустите bun run dev, дождитесь фоновых загрузок и запишите показания графика. Нажмите + Brick. Должен появиться кирпич при прежнем объёме памяти текстур.

## GAME-007 Кристалл на уровне

При наличии Models/crystal.glb в каталоге и рендерере WebGL 2 над центральной монетой вращается 3D-кристалл. Клик или касание выбирает кристалл. Вход персонажа в его область дополнительно увеличивает Touches один раз до выхода, запускает анимацию и звуковой сигнал при включённом звуке. Счёт монет независим. До трёх экземпляров используют одну модель. Remove снимает одну ссылку и оставляет кэш. Unload all удаляет все экземпляры и выгружает модель. Load создаёт первый экземпляр заново. Canvas и каталог без модели сохраняют двумерную игру.

Автотест [Brick Quest skips an absent crystal and releases a failed scene attachment](../../scripts/models.test.mjs)

Вручную — Запустите VITE_ADDRESSABLES_URL= VITE_ADDRESSABLES_GROUPS= bun run dev и откройте игру в браузере с WebGL 2. Проверьте вращение кристалла над центральной монетой и начальный счёт 0 / 3.

Автотест [crystals share a source, remove the selected instance and reload after unloading](../../scripts/models.test.mjs)

Автотест [hero jumps reach each crystal and count only new contacts](../../scripts/models.test.mjs)

Вручную — Добавьте два кристалла. С правого края левой платформы прыгните вверх дважды. Touches должен вырасти на два. Выберите кристалл мышью и нажмите Remove, затем Unload all и Load. На уровне снова один кристалл.

## GAME-008 Запуск с архивом Studio

Диалог Addressables предлагает файлы `.pixibundle`. При выборе файла игра перезапускается с этим бандлом. Параметр bundle загружает бандл с того же источника. До этапов GAME-001 записи бандла заменяют совпадающие ID. Остальные ресурсы используют штатные каталоги. Для полностью покрытых удалённых групп запрос каталога пропускается. Панель показывает размер принятого бандла в байтах и различает Archive и Mixed. Бандл можно отключить и после ошибки запуска.

Автотест [game reads Studio archives in both modes and overlays only matching IDs](../../scripts/game-bundles.test.mjs)

Вручную — В Addressables выберите Open .pixibundle and restart и укажите полный `.pixibundle` того же режима. Дождитесь All sounds ready и проверьте Archive во всех группах и размер бандла в статусе. На WebGL 2 выгрузите кристалл и загрузите снова. Откройте через ?bundle= частичный бандл с одним звуком из трёх и проверьте Mixed у sounds. Для бандла другого формата или режима проверьте ошибку и запуск по Start without bundle.
