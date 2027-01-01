# Сборка и доставка ресурсов

## SHIP-001 Каталог группы

При замене файла его адрес ресурса остаётся стабильным, а URL с хешем содержимого меняется. Остальные группы и старые версии сохраняются.

Автотест [standalone group keeps stable addresses, content hashes and atlas frames](../../scripts/addressables.test.mjs)

Автотест [replacing a file changes its URL and preserves other groups and old versions](../../scripts/addressables.test.mjs)

Имена одинаковых картинок внутри импортированного атласа сохраняют отдельные адреса в каталоге и ссылаются на одинаковый URL с теми же координатами кадра.

Автотест [folder paths with equal pixels share a frame and keep both catalog addresses](../../scripts/import-textures.test.mjs)

После сохранения удалённые импортированные имена и атласы не входят в обе сборки. Обязательные встроенные текстуры сохраняются отдельно вне удалённого атласа.

Автотест [removed built-in atlas keeps game addresses as standalone files](../../scripts/studio.test.mjs)

Автотест [removed atlases leave the build and can be restored with their settings](../../scripts/import-textures.test.mjs)

## SHIP-002 Выбор источника

Переменные окружения переопределяют сохранённые настройки Addressables. Можно вернуться к локальным ресурсам. Редактор отклоняет неизвестные группы и URL с учётными данными.

Автотест [editor settings can be saved, overridden by the environment and switched back to bundled assets](../../scripts/addressables.test.mjs)

Автотест [editor rejects unknown groups, missing URLs and URL credentials or suffixes](../../scripts/addressables.test.mjs)

## SHIP-003 Публикация

В S3 отправляются только объекты из каталога. Уже существующие объекты с тем же хешем можно использовать повторно. Каталог публикуется последним. Сбой отправки объекта оставляет предыдущий каталог доступным.

Автотест [S3 publishes only referenced objects, accepts existing hashes and updates the catalog last](../../scripts/addressables.test.mjs)

Автотест [a failed object upload leaves the previous catalog intact](../../scripts/addressables.test.mjs)

## SHIP-004 Декодирование

Парсер KTX2 отклоняет несовместимые профили и некорректные диапазоны уровней. Распакованные спрайты совпадают побайтно с отдельными KTX2 для поддерживаемых путей декодирования.

Автотест [compact KTX2 parser rejects incompatible profiles and invalid level ranges](../../scripts/uastc.test.mjs)

Автотест [packed sprites decode byte-for-byte like individual KTX2s on all GPU paths](../../scripts/uastc.test.mjs)

## SHIP-005 Звук

Преобразование WAV сохраняет оригинал и повторно использует неизменённые варианты FLAC. Для сравнительной сборки доступен MP3 из той же записи.

Автотест [WAV conversion keeps the original, verifies FLAC and reuses unchanged variants](../../packages/tests/asset-loader/audio.test.mjs)

Автотест [optional MP3 build and single-file FLAC conversion accept the same recording](../../packages/tests/asset-loader/audio.test.mjs)

## SHIP-006 HTTP-сжатие

При явном gzip;q=0 сервер не выбирает gzip даже при разрешающей звёздочке. Повреждённые записи кэша пересоздаются.

Автотест [gzip negotiation respects an explicit refusal even with a wildcard](../../scripts/gzip.test.mjs)

Автотест [gzip cache reuses valid bytes, repairs damage, and prunes missing assets](../../scripts/gzip.test.mjs)

## SHIP-007 Поставка

Основная сборка использует KTX2 и FLAC по умолчанию, сравнительная — PNG и MP3. Локальная AOT-сборка запускается без удалённых каталогов.

Вручную — В чистой копии с пустыми VITE_ADDRESSABLES_URL и VITE_ADDRESSABLES_GROUPS выполните bun run build:compare. Через bun run preview и bun run preview:png проверьте форматы в Network и запуск игры. Затем выполните bun run build:aot и запустите ./.build/brick-quest. На 127.0.0.1:4173 игра должна стартовать без запросов к внешнему хранилищу.

## SHIP-008 Модели

В обоих режимах сборки модели из assets/Models доставляются в группе extras отдельными GLB без фрагмента атласа. Сборка и предпросмотр при одинаковом уровне используют один вариант GLB, включая результат повторной упаковки и исходник по STUDIO-011. Адрес включает расширение, а имя объекта в удалённом каталоге зависит от содержимого.

Автотест [Studio and both builds keep the original when packing a tiny mesh costs more](../../scripts/models.test.mjs)

Автотест [GLB files stay standalone in both builds and remote catalogs](../../scripts/models.test.mjs)

Автотест [saved model compression reaches hashed Addressables objects](../../scripts/models.test.mjs)

Сжатые изображения встроены в GLB через EXT_texture_webp. Загрузчик PixiJS 3D получает корректные данные геометрии и текстуры из одного файла.

Автотест [model slider compresses embedded textures and preserves alpha](../../scripts/models.test.mjs)

## SHIP-009 Экспорт бандла

Studio упаковывает текущую подборку, а bun run bundle читает сохранённые подборки. Оба экспортируют `.pixibundle` и показывают его размер в байтах. Контейнер содержит JSON-каталог с именем bundle, режимом и записями только выбранных ресурсов. Объекты хранятся по хешу с расширением. Для общего кадра достаточно одного объекта, даже если исходное имя повтора не выбрано. Неизвестный бандл, удалённое или недоступное в выбранном режиме имя вызывают ошибку. Экспорт независим от каталогов групп Addressables.

Формат версии 1 начинается с ASCII `PIXIBND` и байта версии `01`. Затем идут длина каталога, UTF-8-каталог, таблица размеров сохранённых блоков и данные этих блоков. Длина каталога и размеры в таблице записаны как uint32 little-endian. Уникальные объекты следуют в порядке их первого появления в `files`. Каждый объект делится на независимые блоки по 1 МиБ, последний может быть меньше. Распакованный размер каждого блока выводится из `fileBytes`. Если сохранённый размер равен распакованному, блок хранится напрямую. Если он меньше, данные используют [формат блока LZ4](https://github.com/lz4/lz4/blob/dev/doc/lz4_Block_format.md).

Автотест [mixed bundles contain only selected addresses and unique encoded objects](../../scripts/bundles.test.mjs)

Автотест [PixiBundle mixes independent LZ4 and raw blocks and restores exact bytes](../../scripts/pixi-bundle.test.mjs)

Вручную — Скачайте подборку в Studio и экспортируйте её через bun run bundle. Проверьте расширение и сравните указанные размеры с размерами файлов.

## SHIP-010 Чтение бандла в браузере

Игра принимает только `.pixibundle` SHIP-009 своего режима и отклоняет тело ответа без сигнатуры PixiStream. JavaScript распаковывает LZ4 без DecompressionStream. При наличии Web Worker распаковка и проверка идут в отдельном потоке. Размер тела ответа и распакованных данных ограничен 256 МиБ каждый. До регистрации проверяются версия, структура каталога, доступность декодера, размеры и хеши всех объектов. Общий файл получает один blob URL, адреса кадров сохраняют координаты. Повреждение данных, неизвестный формат и несовпадение режима прерывают запуск.

Автотест [game reads Studio archives in both modes and overlays only matching IDs](../../scripts/game-bundles.test.mjs)

Автотест [game rejects incompatible, truncated and altered archives before registration](../../scripts/game-bundles.test.mjs)

Автотест [game rejects tar and tar.gz bundles with a PixiBundle format error](../../scripts/game-bundles.test.mjs)

Автотест [PixiBundle rejects invalid versions, lengths, LZ4 blocks and object hashes](../../scripts/pixi-bundle.test.mjs)

## SHIP-011 Библиотека для других приложений

Команда bun run pack:npm создаёт архив pixi-stream с ESM, типами, SKILL.md и тремя внутренними пакетами. PixiJS ^8.21.0 подключается как peer dependency. Команда bun run pack:library сохраняет имя @pixi-stream/asset-loader.

Автотест [npm and local archives expose the loader with bundled dependencies and agent guidance](../../scripts/pack-library.test.mjs)

Вручную — Установите npm-архив в отдельное приложение, проверьте импорт PixiStream, типы и сборку Vite.
