# Studio и атласы

## STUDIO-001 Границы отступов

В asset-settings.json параметры padding и border принимают целые от 0 до 32, extrude — от 0 до 8 включительно. Отсутствующие значения равны нулю. Выход за границы, строки и дроби отклоняются.

Автотест [atlas spacing defaults to zero and accepts only integers within each limit](../../scripts/asset-settings.test.mjs)

## STUDIO-002 Переполнение

Для фиксированного квадратного листа остаток переносится на следующий лист. Спрайт крупнее листа исключается из упаковки. Например, пять квадратов 64 × 64 занимают два листа 128 × 128 в раскладке 4 + 1.

Автотест [square sheets respect dimensions, overflow, and oversize exclusions](../../scripts/studio.test.mjs)

## STUDIO-003 Границы кадра

Padding разделяет соседние кадры по обеим осям без внешнего поля. Border задаёт поле листа. Extrude дублирует крайние пиксели за пределами кадра, сохраняя размер кадра.

Автотест [padding separates frames on both axes without adding an outer border](../../scripts/studio.test.mjs)

Автотест [border and extrude surround the frame without changing its size](../../scripts/studio.test.mjs)

## STUDIO-004 KTX2

Кадры на ненулевых смещениях декодируются как отдельные изображения. При масштабе 50% логический размер текстуры вдвое больше физического. Отступы сохраняют выравнивание блоков.

Автотест [square KTX2 frames keep original blocks at nonzero offsets and correct scaled dimensions](../../scripts/studio.test.mjs)

Автотест [padded square and automatic KTX2 sheets decode at aligned offsets](../../scripts/studio.test.mjs)

## STUDIO-005 Предпросмотр и сохранение

Зум меняет только предпросмотр. Сохранённые настройки группы доступны после перезагрузки редактора.

Вручную — В рабочей копии без пользовательских настроек запустите bun run studio. Выберите группу, задайте масштаб 50%, смените зум и убедитесь, что размеры кадров прежние. Сохраните и обновите страницу. Для этой группы должен остаться масштаб 50% в интерфейсе и значение scale 50 в asset-settings.json.

## STUDIO-006 Импорт картинок

Studio создаёт атлас и добавляет в него внешние PNG, JPG, JPEG, WebP и AVIF. При выборе или перетаскивании папки сохраняется структура подпапок. В assets/Atlases сохраняются копии PNG. Повреждённый файл останавливает импорт подборки до записи. Для сборки атласы пакуются независимо в группе extras.

Автотест [JPG and JPEG originals import into PNG frames and skip repeated JPEG pixels](../../scripts/import-textures.test.mjs)

Автотест [atlas imports deduplicate pixels within a selection and on later uploads](../../scripts/import-textures.test.mjs)

## STUDIO-007 Повторы внутри одного атласа

При выборе и записи Studio сравнивает нормализованные изображения. Идентичные пиксели по разным путям видны отдельными строками с пометкой **Duplicate** у дополнительных имён. Все используют один кадр и общий выбор для упаковки. Повтор с совпадающим путём пропускается. Разные изображения с одинаковым именем получают разные адреса. Для уже сохранённых идентичных копий в одной папке сканирование предпочитает короткое имя без числового суффикса.

Автотест [atlas imports deduplicate pixels within a selection and on later uploads](../../scripts/import-textures.test.mjs)

Автотест [folder paths with equal pixels share a frame and keep both catalog addresses](../../scripts/import-textures.test.mjs)

## STUDIO-008 Удаление отдельных текстур

Корзина удаляет выбранное имя, включая имя повтора. При удалении основного кадра оставшийся повтор становится самостоятельным. Пустой атлас остаётся доступен. Раздел **Deleted textures** позволяет вернуть строку после сохранения. Файлы на диске не удаляются.

Автотест [removing an atlas path promotes its repeat and preserves restorable originals](../../scripts/import-textures.test.mjs)

## STUDIO-009 Удаление атласа

Удаление всего атласа требует подтверждения. После сохранения он остаётся в разделе **Deleted atlases** с прежними настройками, доступен для восстановления и не упаковывается.

Автотест [removed atlases leave the build and can be restored with their settings](../../scripts/import-textures.test.mjs)

## STUDIO-010 Импорт и просмотр моделей

Studio принимает одну модель GLB, glTF, OBJ или FBX с сопутствующими файлами и сохраняет автономный GLB в assets/Models. Импорт отклоняет обрезанный заголовок, внешние ссылки в GLB и совпадение имени. В предпросмотре доступны вращение, зум и сброс камеры.

Автотест [Studio converts OBJ, FBX and glTF with sidecars to binary models](../../scripts/models.test.mjs)

Автотест [model import rejects damaged or external GLB and never overwrites](../../scripts/models.test.mjs)

Вручную — Откройте **3D Models** через bun run studio. Поверните crystal.glb мышью, приблизьте колесом и нажмите **Reset camera**. После перехода к звукам и обратно модель видна.

## STUDIO-011 Сжатие моделей

Каждая модель использует исходный GLB по умолчанию. Единственный ползунок принимает целый уровень от 0 до 100. На нуле сжатие выключено. До 50 включительно упаковка не упрощает сетку. Выше 50 целевая доля треугольников уменьшается до 10% на максимуме. Упрощение защищает открытые края и границы атрибутов. Допуск ошибки gltfpack растёт от 1% до 2% размера сетки. Studio показывает размер и фактическое число треугольников до и после обработки. Каждая сетка учитывается один раз независимо от числа экземпляров. Сброс возвращает оригинал.

При упрощении небольших сеток Studio сравнивает варианты с Meshopt и без него. После упаковки проверяются координаты и индексы треугольников. При нулевой или неконечной площади Studio повторяет упаковку без квантования и упрощения. При повторном вырождении или отсутствии экономии Studio использует оригинал и сообщает об этом.

Автотест [high compression preserves crystal facets and reports the actual GLB counts](../../scripts/models.test.mjs)

Автотест [compression preserves a tiny triangle beside a large mesh](../../scripts/models.test.mjs)

Автотест [high compression simplifies a dense grid while retaining its open border](../../scripts/models.test.mjs)

Автотест [Studio and both builds keep the original when packing a tiny mesh costs more](../../scripts/models.test.mjs)

Автотест [Meshopt preview matches both builds and keeps original GLB intact](../../scripts/models.test.mjs)

Автотест [saved model compression reaches hashed Addressables objects](../../scripts/models.test.mjs)

Вручную — Выберите crystal.glb. На уровнях 90 и 100 проверьте уменьшение размера, сохранение силуэта, граней и 32 треугольников в строке **Triangles**. На нуле проверьте исходный размер 4,11 КиБ.

Автотест [one compression slider preserves topology targets through level 50](../../scripts/models.test.mjs)

При ненулевом уровне Studio пробует перекодировать встроенные PNG, JPEG и WebP в WebP с сохранением размеров и альфа-канала. Увеличивающие размер замены отбрасываются. Для моделей с изображениями виден их суммарный размер до и после.

Автотест [model slider compresses embedded textures and preserves alpha](../../scripts/models.test.mjs)

## STUDIO-012 Пользовательские бандлы

Studio позволяет создать, переименовать, изменить и удалить бандл. Выбор целого атласа или всей библиотеки фиксирует список текущих файлов. Один ресурс может входить в несколько бандлов. В asset-settings.json поле bundles сопоставляет имя непустому списку уникальных путей внутри assets. Без этого поля подборок нет. Недоступные записи видны отдельно и блокируют экспорт выбранного бандла до исправления. После успешной упаковки Studio показывает имя и размер скачиваемого файла в байтах.

Автотест [Studio persists custom bundles and rejects invalid selections](../../scripts/bundles.test.mjs)

Вручную — Откройте **Bundles**, задайте имя, отметьте core, звуки и модель. Скачайте `.pixibundle` и сравните размер файла с указанным в статусе. Нажмите **Apply**, снова откройте подборку и проверьте отметки. Удалите подборку с подтверждением. Исходные файлы должны остаться в библиотеке.

## STUDIO-013 Язык интерфейса

Ссылка **Asset Studio** из игры открывает страницу с языком `en`. Навигация, настройки, диалоги, подсказки, доступные подписи, категории ресурсов и сообщения Studio отображаются на английском. Для отображения чисел Studio использует английское форматирование. Пользовательские имена и пути показываются в исходном виде.

Автотест [Studio declares English as the page language](../../scripts/studio.test.mjs)

Автотест [Studio returns English resource categories and request errors](../../scripts/studio.test.mjs)

Автотест [atlas imports deduplicate pixels within a selection and on later uploads](../../scripts/import-textures.test.mjs)

Вручную — Перейдите из игры по ссылке **Asset Studio**. Откройте **Atlases**, **Sounds**, **3D Models**, **Bundles**, **Create atlas** и подтверждение **Delete atlas**. Проверьте подписи, доступные имена и английский формат размеров.

## STUDIO-014 Локальное сжатие видео

Окно **Video** принимает один MP4, MOV или WebM. Studio обрабатывает его в Web Worker через WebCodecs без отправки файла на сервер, изменения оригинала, настроек проекта или сборок. **Auto** выбирает **Light** при доступных браузеру данных о числе логических ядер до четырёх или объёме памяти до 4 ГиБ включительно, иначе **Balanced**. Пределы для Light, Balanced и High quality составляют соответственно 854 × 480 при 24 кадрах/с, 1280 × 720 и 1920 × 1080 при 30 кадрах/с. При расчёте учитываются ориентация и пропорции, стороны округляются до чётных без увеличения. Частота ограничивается при превышении порога по оценке начальных кадров. Целевой битрейт зависит от размера кадра, частоты, длительности, размера файла и наличия звука.

При ошибке Studio переходит к Light, затем к WebM (VP8/Opus), если MP4 (H.264/AAC) недоступен. Используются основные видео и звук. Потеря основной звуковой дорожки при выборе кодека недопустима. Статус показывает ход работы и фактический профиль. Сравнение и скачивание доступны только для меньшего непустого результата до 128 МиБ. Отмена и закрытие окна завершают обработку.

Автотест [Auto limits video resolution and frame rate on low-end devices](../../scripts/video.test.mjs)

Автотест [video presets respect orientation and never upscale small or slow inputs](../../scripts/video.test.mjs)

Автотест [video bitrate adapts to source size and leaves room for audio](../../scripts/video.test.mjs)

Автотест [video compression retries lighter settings and falls back to WebM](../../scripts/video.test.mjs)

Автотест [video compression rejects empty output and never offers a larger file](../../scripts/video.test.mjs)

Автотест [video compression stops after the first smaller output and rejects equal sizes](../../scripts/video.test.mjs)

Вручную — Откройте **Video** в Studio, выберите MP4 со звуком, начните и отмените обработку. Повторите в Light, сравните версии, скачайте файл и проверьте его размер, воспроизведение и звук. Выберите повреждённый файл и проверьте сообщение без ссылки на скачивание.

## STUDIO-015 Управление сжатием видео

В **Compress** без дополнительных настроек действует STUDIO-014. **Rate control** принимает Auto, целевой переменный или постоянный битрейт в целых кбит/с от 32 до 50 000, качество от 0 до 100 либо лимит всего файла от 0,05 до 128 МиБ. Один кбит/с равен 1000 бит/с. Оценка размера видеодорожки по битрейту не включает звук и контейнер. После сжатия Studio показывает фактическую среднюю скорость видеодорожки.

При лимите Studio вычитает из бюджета запас на контейнер и целевой объём звука с учётом длительности отрезка. После превышения возможны ещё две попытки со снижением битрейта. Невыполнимый лимит вызывает ошибку. Превышающий его файл не выдаётся.

Выбранный явно кодек H.264 или HEVC даёт MP4, VP8, VP9 или AV1 — WebM. При недоступности выбранного кодека подмена запрещена. Ограничения разрешения и частоты переопределяют профиль, без увеличения исходных значений. Доступны интервал ключевых кадров 1–30 с, границы отрезка в секундах, битрейт звука, сведение в моно и явное удаление звука. Кнопка сброса возвращает исходные настройки. Изменение параметров убирает устаревший результат.

Автотест [video rate controls pass kilobits, constant or variable rate and quality independently](../../scripts/video.test.mjs)

Автотест [video size budget accounts for sound and trim and refuses impossible targets](../../scripts/video.test.mjs)

Автотест [video size retries lower the bitrate and never offer oversized results](../../scripts/video.test.mjs)

Автотест [manual video controls respect explicit codecs, orientation, slow sources and muted audio](../../scripts/video.test.mjs)

Автотест [invalid manual video settings are rejected before encoding](../../scripts/video.test.mjs)

Вручную — В **Video** сожмите MP4 при 900 кбит/с без звука, затем ограничьте размер до 1 МиБ со звуком. Проверьте дорожки и средний битрейт через ffprobe. Размер второго файла не должен превышать 1 048 576 байт.

## STUDIO-016 Разделение видео и звука

**Remove audio** копирует основную видеодорожку без звука. **Extract audio** копирует основную звуковую дорожку в отдельный файл с аудиоплеером. Обе операции используют весь исходный файл без настроек компрессора, перекодирования или требования экономии. Результат ограничен 128 МиБ. При отсутствии звука или невозможности копирования Studio выводит ошибку. Смена режима сбрасывает предыдущую ссылку и останавливает воспроизведение.

Автотест [track export preserves video or AAC packets and drops the other track](../../scripts/video-tracks.test.mjs)

Автотест [track export explains when there is no audio to remove or extract](../../scripts/video-tracks.test.mjs)

Вручную — В **Video** выберите MP4 с AAC. Сохраните копию через **Remove audio**, проверьте отсутствие звука. Переключитесь на **Extract audio**, убедитесь, что старая ссылка исчезла, выгрузите M4A и проверьте его воспроизведение.

## STUDIO-017 Совместимый экспорт и сжатие аудио

**Audio** принимает один файл с диска, исходник из **Sounds** или извлечённую дорожку из **Video** через **Open in Audio**. Экспорт независим от Save и сборок SHIP-005. FFmpeg на локальном сервере Studio обрабатывает первую звуковую дорожку в моно или стерео до 10 минут. Лимит исходного файла — 64 МиБ. Приложение удаляет временные файлы и не изменяет оригинал. Отмена и замена файла исключают показ устаревшего результата.

На выходе доступны MP3 и M4A с AAC-LC. Adaptive дополнительно поддерживает Opus в Ogg (.opus). В **Adaptive** подбор идёт раздельно для MP3 (VBR Q1, Q3, Q5) и AAC-LC (128, 96, 72, 48 кбит/с в моно или 224, 160, 128, 96 в стерео). Если средний битрейт файла по размеру и декодированной длительности не превышает 96 кбит/с, Adaptive заменяет ряд AAC-LC общим набором целей для AAC-LC и Opus. Начальная цель равна 90% среднего битрейта с округлением вниз до кратного 8 кбит/с, минимум 24 кбит/с. Далее до четырёх шагов по 8 кбит/с до нижней границы 24. Opus использует libopus, 48 кГц и ограниченный VBR. При отсутствии libopus попытка отмечается как недоступная. Для меньших копий Studio проверяет декодирование, каналы, длительность с допуском 0,1 с и SDR каждого канала относительно исходника на общей частоте. Для каждого кодека порог в дБ равен лучшему пройденному минимуму по каналам минус 6, с нижней границей 14 и верхней 30. При отсутствии оценки или падении ниже порога дальнейшее снижение для этого кодека останавливается. Точное совпадение PCM дополнительной оценки не требует. Пользователь получает самую маленькую прошедшую копию каждого формата. При наличии MP3 он первым предлагается для воспроизведения, если браузер его поддерживает. SDR не гарантирует субъективного качества.

Для MP3 и AAC-LC **Optimize · No re-encoding**, Smart и Adaptive удаляют метаданные без повторного кодирования. Для MP3 отключена запись новых ID3. При наличии локального go-mp3packer Studio дополнительно пробует перепаковку кадров MP3 без пересчёта кодов Хаффмана и обновляет таблицу поиска. Для обеих копий требуется совпадение хешей декодированного в FFmpeg PCM, частоты и числа каналов. Studio оставляет меньшую из прошедших точных копий, показывает метод и экономию в байтах. Сбой или отсутствие перепаковщика не отменяет обычную очистку. В Optimize и Smart нет перехода к кодированию с потерями.

Для MP3 с распознаваемыми тегами ID3 Smart сначала удаляет их напрямую, сохраняя все кадры, включая Info/Xing. Если проверка не проходит, Studio пробует очистку через FFmpeg. В интерфейсе результат доступен как MP3.

Автотест [smart MP3 strips tags without rewriting the seek frame](../../scripts/audio-compressor.test.mjs)

**Smart · Keep bitrate** дополнительно требует точного совпадения положительного битрейта потока в бит/с по FFprobe до округления. При неизвестном или изменённом битрейте попытка отклоняется. Для других входных форматов Smart возвращает пустой список. Studio сообщает, найдена ли меньшая копия с тем же битрейтом и PCM.

Для MP3 с полными кадрами MPEG-1 Layer III в Smart раздел Encoding results показывает число кадров и распределение байтов исходника. Отдельно учитываются ID3, начальный кадр Info или Xing, заголовки с боковой информацией, данные звука с учётом битового резервуара и свободное место внутри кадров. Сумма равна размеру файла. При неподдерживаемой структуре отчёт пропускается. Свободное место не гарантирует экономии при сохранении битрейта.

Автотест [smart audio accounts for MPEG-1 frame bytes](../../scripts/audio-compressor.test.mjs)

Программный режим archive упаковывает MPEG-1 Layer III с одинаковым размером заголовков кадров. Studio группирует одноимённые биты заголовков, сжимает данные Brotli и проверяет побайтное восстановление. В меню сжатия Studio создание архивов скрыто. При выборе .brpack Studio предлагает Restore MP3 и проверяет SHA256 перед выдачей исходного файла. Повреждённые архивы отклоняются. Лимит восстановленного файла — 64 МиБ.

Автотест [MP3 archive restores the original bytes](../../scripts/audio-compressor.test.mjs)

Вручную — Откройте ранее созданный .brpack в Audio, нажмите Restore MP3 и сравните байты с оригиналом.

**MP3 frames only** для полного MPEG-1 Layer III удаляет ID3 и начальный служебный кадр Info или Xing. Звуковые кадры копируются побайтно вместе с обязательными заголовками. Studio предлагает только меньшую копию с тем же битрейтом, частотой и числом каналов. Если декодирование добавляет семплы по краям, Studio показывает их количество и сверяет хеш PCM после обрезки. При несовпадении копия отклоняется. Удаление индекса может снизить точность перемотки.

Автотест [frames export keeps only MP3 audio frames](../../scripts/audio-compressor.test.mjs)

Вручную можно выбрать MP3 или M4A с AAC-LC, битрейт или качество по STUDIO-019, частоту и моно. При сжатии выдаются только меньшие файлы. **Compatibility** отдельно создаёт MP3 44,1 кГц с постоянным битрейтом 128 кбит/с для моно или 192 кбит/с для стерео. В этом режиме возможен рост размера, который показан явно.

Автотест [smart audio preserves stream bitrate and decoded samples](../../scripts/audio-compressor.test.mjs)

Автотест [adaptive audio stops on a weak channel, missing scores or a steep quality drop](../../scripts/audio-compressor.test.mjs)

Автотест [audio cleanup preserves decoded MP3 samples and refuses a larger repeat](../../scripts/audio-compressor.test.mjs)

Автотест [MP3 cleanup removes ID3 without adding encoder tags or changing decoded samples](../../scripts/audio-compressor.test.mjs)

Автотест [MP3 cleanup and Adaptive repack padded frames without changing the sound](../../scripts/audio-compressor.test.mjs)

Автотест [adaptive audio adapts to low bitrate MP3](../../scripts/audio-compressor.test.mjs)

Автотест [adaptive audio compares rates and exports only smaller MP3 and AAC-LC copies](../../scripts/audio-compressor.test.mjs)

Автотест [adaptive audio drops a much smaller MP3 when encoding loses the input tone](../../scripts/audio-compressor.test.mjs)

Автотест [manual audio export applies mono, sample rate and MP3 quality](../../scripts/audio-compressor.test.mjs)

Автотест [audio export rejects bad settings, unreadable input and cancellation](../../scripts/audio-compressor.test.mjs)

Автотест [compatibility export makes a 44.1 kHz MP3 even when conversion costs bytes](../../scripts/audio-compressor.test.mjs)

Вручную — В **Sounds** выберите coin.wav и нажмите **Compress audio**. Запустите Adaptive, сравните версии на одной позиции, скачайте MP3 и M4A и проверьте форматы и размеры. В **Video** извлеките дорожку, нажмите **Open in Audio** и проверьте режим Compatibility. Отмените обработку внешнего файла и убедитесь, что ссылка на старый результат не появилась.

## STUDIO-018 Конвертация аудио

В **Audio → Convert** любой поддерживаемый вход STUDIO-017 можно перекодировать в MP3 или M4A с AAC-LC. Для MP3 по умолчанию выбран M4A, для остальных файлов — MP3. Ручной выбор формата сохраняется при замене исходника до закрытия окна. Настройки битрейта, качества, частоты и сведения в моно совпадают с ручным сжатием по STUDIO-017 и STUDIO-019.

В Convert доступен проверенный результат независимо от экономии. Studio показывает фактическую разницу размеров, включая рост, и позволяет сравнивать записи и скачивать копию с расширением выбранного формата. Ошибка проверки формата, числа каналов или длительности исключает скачивание. Смена режима сбрасывает предыдущую ссылку. Правила отбора в Compress не меняются.

Автотест [audio conversion keeps larger AAC-LC from MP3 while compression refuses it](../../scripts/audio-compressor.test.mjs)

Автотест [audio conversion exports WAV and M4A to MP3 with the requested channels and sample rate](../../scripts/audio-compressor.test.mjs)

Автотест [audio conversion validates the target format and encoding settings](../../scripts/audio-compressor.test.mjs)

Вручную — Откройте **Audio → Convert**, выберите MP3, проверьте выбор M4A и скачивание результата. Переключитесь на Compress и проверьте скрытие ссылки. Вернитесь в Convert, вручную выберите выходной формат и замените исходный файл. Выбор должен сохраниться.

## STUDIO-019 Битрейт и качество аудио

В ручном **Compress** и в **Convert** для MP3 и M4A доступны **Bitrate** и **Quality (VBR)**. В запрос передаётся только выбранный параметр. По умолчанию для MP3 действует Q2, для AAC-LC — 128 кбит/с. При переключении форматов Studio помнит выбор и значения отдельно для каждого. Изменение настройки скрывает предыдущий результат.

**Bitrate** задаёт целевой битрейт AAC-LC целым числом от 16 до 320 кбит/с или постоянный битрейт MP3 из списка для выбранной частоты. Для MP3 при Auto и частотах от 32 кГц доступны 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256 и 320 кбит/с. При 16 и 24 кГц доступны 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144 и 160 кбит/с. При смене частоты неподдерживаемое значение заменяется ближайшим доступным.

**Quality (VBR)** задаёт целый уровень от Q0 (наивысшее качество) до Q9 (сильное сжатие). MP3 использует эту шкалу напрямую, AAC-LC получает параметр FFmpeg `(10 − Q) / 5`. Одновременное задание двух параметров или недопустимое значение вызывает ошибку до кодирования. В результатах кодирования виден выбранный параметр, в сравнении записей — битрейт потока по FFprobe или оценка по размеру и длительности с отметкой ≈.

Автотест [MP3 bitrate sets the stream rate in compression and conversion](../../scripts/audio-compressor.test.mjs)

Автотест [AAC quality controls the encoded size in compression and conversion](../../scripts/audio-compressor.test.mjs)

Автотест [audio rate control rejects conflicting targets and unsupported MP3 bitrates](../../scripts/audio-compressor.test.mjs)

Вручную — В Audio загрузите WAV, для каждого формата в Compress и Convert проверьте Bitrate и Quality (VBR). Сравните битрейт скачанных копий с FFprobe. Переключите частоту MP3 с 44,1 на 24 кГц и проверьте ограничение до 160 кбит/с. Смените формат и вернитесь к предыдущему. Проверьте сохранение уровней качества и сброс ссылки.

## STUDIO-020 Обрезка аудио

В **Audio → Trim** для аудиофайлов STUDIO-017 задайте начало и конец в секундах. Пустой конец означает конец записи. **Play selection** воспроизводит выбранный фрагмент. Изменение границ сбрасывает предыдущую ссылку. Отрицательные, обратные, пустые и выходящие за пределы записи интервалы отклоняются. Границы округляются до ближайшего семпла.

**Trim MP3** сохраняет число каналов. Для MPEG-1 Layer III с подходящим служебным кадром Studio пробует сохранить исходный битрейт и семплы выбранного интервала, проверяя результат по хешу PCM. Если точная обрезка недоступна, Studio перекодирует MP3 с исходным битрейтом, округлённым до кбит/с, при наличии такого значения у кодировщика. Иначе выдаёт ошибку. Для других входов используется MP3 128 кбит/с в моно или 192 в стерео. Studio сообщает о повторном кодировании, проверяет длительность с допуском 1 мс и выдаёт отдельный файл.

Автотест [audio trim preserves MP3 bitrate and selected samples](../../scripts/audio-compressor.test.mjs)

Автотест [audio trim validates the interval and exports WAV excerpts](../../scripts/audio-compressor.test.mjs)

Вручную — Откройте MP3 в Audio, выберите Trim, задайте границы, прослушайте выделение и скачайте MP3. Проверьте длительность и битрейт. Измените конец и убедитесь, что ссылка исчезла.
