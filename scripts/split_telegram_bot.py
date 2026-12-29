from __future__ import annotations

import argparse
import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable


TOKEN_RE = re.compile(r"\{\{(.*?)\}\}", re.S)
QUOTED_RE = re.compile(r"'([^']*)'|\"([^\"]*)\"")
STATE_RE = re.compile(r"user\.settings\.state\s*==\s*'([^']+)'")

OPENERS = {
    "IF",
    "UNLESS",
    "FOR",
    "FOREACH",
    "WHILE",
    "SWITCH",
    "TRY",
    "FILTER",
    "MACRO",
    "BLOCK",
}

EXTERNAL_TEMPLATES = {
    "start",
    "profile",
    "pays",
    "manage_services",
    "ref_bonus",
    "pricelist_test",
    "checkpay",
}

# Variables created by the parent dispatcher before it calls a child template.
# Built-ins (user, config, tpl, cache, tg_api and others) are supplied by
# Core::Template automatically and must not be passed here.
PARENT_VARS = [
    "args",
    "callback_query",
    "cmd",
    "message",
    "start_args",
    "task",
    "event_name",
    "tg",
    "telegram",
    "response",
    "mainMenuCmd",
    "supportUrl",
    "botUsername",
    "defaultMessageType",
    "checkNotPaidServices",
    "adminRole",
    "modRights",
    "adminAllowed",
    "safety_kind",
    "safety_target",
    "safety_token",
    "safety_key",
    "safety_ready",
    "safety_claim",
    "phone_cancelled",
    "storageMessageType",
    "storageMenuCmd",
    "storageCheckNotPaidServices",
]


@dataclass
class Token:
    index: int
    start: int
    end: int
    line: int
    raw: str
    expr: str
    word: str
    kind: str
    depth_before: int = 0
    match: int | None = None


@dataclass
class Definition:
    name: str
    text: str
    start: int
    kind: str


@dataclass
class TemplateSpec:
    template_id: str
    title: str
    kind: str
    condition: str
    source_line: int
    body: str


def normalize_expr(value: str) -> str:
    return " ".join(value.strip().split())


def first_word(expr: str) -> str:
    match = re.match(r"([A-Za-z_][A-Za-z0-9_]*)", expr)
    return match.group(1).upper() if match else ""


def token_kind(expr: str) -> str:
    if not expr or expr.startswith("#"):
        return "comment"
    word = first_word(expr)
    if word == "END":
        return "end"
    if word in {"ELSIF", "ELSE", "CASE"}:
        return "middle"
    if word in OPENERS:
        return "open"
    if re.search(r"(?:^|\s)=\s*BLOCK\b", expr, re.I) or re.match(r"^BLOCK\b", expr, re.I):
        return "open"
    return "other"


def lex(source: str) -> list[Token]:
    tokens: list[Token] = []
    stack: list[int] = []
    for index, match in enumerate(TOKEN_RE.finditer(source)):
        expr = normalize_expr(match.group(1))
        token = Token(
            index=index,
            start=match.start(),
            end=match.end(),
            line=source.count("\n", 0, match.start()) + 1,
            raw=match.group(0),
            expr=expr,
            word=first_word(expr),
            kind=token_kind(expr),
            depth_before=len(stack),
        )
        if token.kind == "open":
            stack.append(index)
        elif token.kind == "end":
            if not stack:
                raise ValueError(f"Лишний END в строке {token.line}")
            opened = stack.pop()
            tokens[opened].match = index
            token.match = opened
        tokens.append(token)
    if stack:
        token = tokens[stack[-1]]
        raise ValueError(f"Не закрыт блок {token.word or token.expr} из строки {token.line}")
    return tokens


def slugify(value: str, fallback: str) -> str:
    value = value.strip().lower()
    value = value.replace("ё", "е")
    value = re.sub(r"[^a-z0-9а-я]+", "_", value, flags=re.I)
    value = re.sub(r"_+", "_", value).strip("_")
    return (value[:42] or fallback).strip("_")


def unique_id(base: str, used: set[str]) -> str:
    candidate = base
    number = 2
    while candidate in used:
        candidate = f"{base}_{number}"
        number += 1
    used.add(candidate)
    return candidate


def case_values(expr: str) -> list[str]:
    return [a or b for a, b in QUOTED_RE.findall(expr)]


def case_id(index: int, expr: str, used: set[str]) -> tuple[str, str]:
    values = case_values(expr)
    if values:
        label = values[0]
        title = label if len(values) == 1 else f"{label} (+{len(values) - 1})"
        slug = slugify(label, f"case_{index:03d}")
    else:
        stripped = re.sub(r"^CASE\s*", "", expr, flags=re.I).strip()
        if not stripped or stripped.upper() == "DEFAULT":
            label = "default"
            title = "Команда по умолчанию и ожидание ввода"
        else:
            label = stripped
            title = stripped
        slug = slugify(label, "default")
    return unique_id(f"tg_{index:03d}_{slug}", used), title


def state_id(index: int, expr: str, used: set[str]) -> tuple[str, str]:
    match = STATE_RE.search(expr)
    if match:
        state = match.group(1)
        return unique_id(f"tg_state_{index:03d}_{slugify(state, 'state')}", used), f"Состояние {state}"
    if re.match(r"^ELSE\b", expr, re.I):
        return unique_id(f"tg_state_{index:03d}_else", used), "Состояние по умолчанию"
    return unique_id(f"tg_state_{index:03d}", used), f"Обработчик состояния {index}"


def definitions(tokens: list[Token], source: str) -> dict[str, Definition]:
    result: dict[str, Definition] = {}
    for token in tokens:
        if token.depth_before != 0 or token.match is None:
            continue
        name = ""
        text_start = token.start
        if token.word == "BLOCK":
            rest = re.sub(r"^BLOCK\s*", "", token.expr, flags=re.I).strip()
            name = rest.split()[0] if rest else ""
        elif token.word == "MACRO":
            match = re.match(r"MACRO\s+([A-Za-z_][A-Za-z0-9_]*)", token.expr, re.I)
            name = match.group(1) if match else ""
        if name:
            end_token = tokens[token.match]
            result[name] = Definition(
                name=name,
                text=source[text_start:end_token.end],
                start=text_start,
                kind=token.word.lower(),
            )
    return result


def used_definitions(body: str, all_defs: dict[str, Definition]) -> list[Definition]:
    ordered: list[Definition] = []
    visited: set[str] = set()

    def visit(name: str) -> None:
        if name in visited or name not in all_defs:
            return
        visited.add(name)
        definition = all_defs[name]
        for dependency in sorted(all_defs):
            if dependency == name:
                continue
            if re.search(rf"\b{re.escape(dependency)}\b", definition.text):
                visit(dependency)
        ordered.append(definition)

    for name in sorted(all_defs, key=lambda key: body.find(key) if body.find(key) >= 0 else 10**12):
        if name in body and re.search(rf"\b{re.escape(name)}\b", body):
            visit(name)
    return ordered


def vars_literal() -> str:
    lines = ["    " + name + " = " + name for name in PARENT_VARS]
    return "{{ my_vars = {\n" + "\n".join(lines) + "\n} }}"


def call_text(template_id: str, stop_after: bool = False) -> str:
    result = f"{vars_literal()}\n{{{{ tpl.id('{template_id}').parse('vars', my_vars) }}}}"
    if stop_after:
        result += "\n{{ STOP }}"
    return result


def source_reference(line: int, title: str) -> str:
    return f"{{{{# {title}. Источник: docs/telegram-bot-template-vbios-local.txt:{line} #}}}}"


def render_template(spec: TemplateSpec, all_defs: dict[str, Definition]) -> str:
    parts = [
        f"{{{{# Шаблон {spec.template_id}: {spec.title} #}}}}",
        f"{{{{# Тип: {spec.kind}; условие: {spec.condition[:240]} #}}}}",
        source_reference(spec.source_line, spec.title),
    ]
    defs = used_definitions(spec.body, all_defs)
    if defs:
        parts.append("{{# Общие определения, необходимые этому шаблону. #}}")
        parts.extend(definition.text for definition in defs)
    parts.append(spec.body.strip())
    return "\n\n".join(parts).rstrip() + "\n"


def find_switch(tokens: list[Token]) -> Token:
    for token in tokens:
        if token.depth_before == 0 and token.word == "SWITCH" and re.match(r"SWITCH\s+cmd\b", token.expr, re.I):
            return token
    raise ValueError("В исходном шаблоне не найден SWITCH cmd")


def contains_direct_stop(tokens: list[Token], start_pos: int, end_pos: int, depth: int) -> bool:
    return any(
        start_pos < token.start < end_pos and token.depth_before == depth and token.word == "STOP"
        for token in tokens
    )


def build() -> tuple[list[TemplateSpec], list[tuple[int, int, str]]]:
    raise NotImplementedError


def split_bot(source: str) -> tuple[str, list[TemplateSpec], list[dict]]:
    tokens = lex(source)
    switch = find_switch(tokens)
    switch_end = tokens[switch.match] if switch.match is not None else None
    if not switch_end:
        raise ValueError("SWITCH cmd не закрыт")

    all_defs = definitions(tokens, source)
    used_ids: set[str] = set()
    specs: list[TemplateSpec] = []
    replacements: list[tuple[int, int, str]] = []
    manifest: list[dict] = []

    def add_spec(
        template_id: str,
        title: str,
        kind: str,
        condition: str,
        line: int,
        body: str,
    ) -> None:
        specs.append(TemplateSpec(template_id, title, kind, condition, line, body))
        manifest.append({
            "id": template_id,
            "title": title,
            "kind": kind,
            "condition": condition,
            "source_line": line,
            "file": f"commands/{template_id}.tt",
        })

    # First pass: top-level IF/ELSIF branches before SWITCH cmd. Only a branch
    # with an unconditional STOP can be moved safely. The parent keeps STOP so
    # it cannot fall through after the child returns.
    handled_branches: set[tuple[int, int]] = set()
    branch_number = 0
    for token in tokens:
        if token.start >= switch.start:
            break
        if token.depth_before != 0 or token.word != "IF" or token.match is None:
            continue
        if token.match > switch.index:
            continue
        if token.expr.startswith("IF cmd == 'ticket_reply'"):
            continue
        end_index = token.match
        delimiters = [token]
        for candidate in tokens[token.index + 1:end_index]:
            if candidate.depth_before == 1 and candidate.word in {"ELSIF", "ELSE"}:
                delimiters.append(candidate)
        for position, delimiter in enumerate(delimiters):
            body_start = delimiter.end
            next_token = delimiters[position + 1] if position + 1 < len(delimiters) else tokens[end_index]
            body_end = next_token.start
            if not contains_direct_stop(tokens, body_start, body_end, 1):
                continue
            body = source[body_start:body_end]
            nonempty = [
                part for part in QUOTED_RE.sub("", TOKEN_RE.sub("", body)).split()
                if part
            ]
            compact_tokens = [
                candidate.word for candidate in tokens
                if body_start <= candidate.start < body_end and candidate.word != "STOP" and candidate.kind != "comment"
            ]
            if not nonempty and not compact_tokens:
                continue
            key = (body_start, body_end)
            if key in handled_branches:
                continue
            handled_branches.add(key)
            branch_number += 1
            label = "else" if delimiter.word == "ELSE" else delimiter.expr
            template_id = unique_id(f"tg_pre_{branch_number:03d}_{slugify(label, 'branch')}", used_ids)
            title = f"Предварительный обработчик: {delimiter.expr[:90]}"
            add_spec(template_id, title, "handler", delimiter.expr, delimiter.line, body)
            replacements.append((body_start, body_end, "\n" + call_text(template_id, stop_after=True) + "\n"))

    # Second pass: direct CASE branches of SWITCH cmd.
    case_tokens = [
        token for token in tokens[switch.index + 1:switch_end.index]
        if token.depth_before == 1 and token.word == "CASE"
    ]
    command_number = 0
    default_case: Token | None = None
    default_body_span: tuple[int, int] | None = None
    for position, case_token in enumerate(case_tokens):
        next_token = case_tokens[position + 1] if position + 1 < len(case_tokens) else switch_end
        body_start, body_end = case_token.end, next_token.start
        expression = re.sub(r"^CASE\s*", "", case_token.expr, flags=re.I).strip()
        if not expression or expression.upper() == "DEFAULT":
            default_case = case_token
            default_body_span = (body_start, body_end)
            continue
        command_number += 1
        template_id, title = case_id(command_number, case_token.expr, used_ids)
        body = source[body_start:body_end]
        if "tg.response" in body:
            # A child template only returns a JSON action; the parent sends it
            # later. Such a branch must stay in the dispatcher.
            continue
        add_spec(template_id, title, "command", case_token.expr, case_token.line, body)
        replacements.append((body_start, body_end, "\n" + call_text(template_id) + "\n"))

    # Third pass: split the state IF/ELSIF chain inside CASE DEFAULT.
    if default_case and default_body_span:
        default_start, default_end = default_body_span
        state_if = None
        for candidate in tokens:
            if not (default_start <= candidate.start < default_end):
                continue
            if candidate.depth_before == 1 and candidate.word == "IF" and STATE_RE.search(candidate.expr):
                state_if = candidate
                break
        if state_if and state_if.match is not None:
            state_end_token = tokens[state_if.match]
            state_delimiters = [state_if]
            for candidate in tokens[state_if.index + 1:state_end_token.index]:
                if candidate.depth_before == 2 and candidate.word in {"ELSIF", "ELSE"}:
                    state_delimiters.append(candidate)
            state_number = 0
            state_covered = False
            for position, delimiter in enumerate(state_delimiters):
                body_start = delimiter.end
                next_token = state_delimiters[position + 1] if position + 1 < len(state_delimiters) else state_end_token
                body_end = next_token.start
                condition = delimiter.expr
                body = source[body_start:body_end]
                state_covered = True
                if "tg.response" in body:
                    continue
                if position > 0 and delimiter.word == "ELSIF" and not STATE_RE.search(condition):
                    # Keep unexpected helper branches inline; they are not states.
                    continue
                state_number += 1
                template_id, title = state_id(state_number, condition, used_ids)
                add_spec(template_id, title, "state", condition, delimiter.line, body)
                replacements.append((body_start, body_end, "\n" + call_text(template_id) + "\n"))
            if not state_covered:
                default_case = None

    # Replace from the end of the file so offsets stay valid.
    replacements.sort(key=lambda item: (item[0], item[1]), reverse=True)
    for start, end, _ in replacements:
        for other_start, other_end, _ in replacements:
            if (start, end) == (other_start, other_end):
                continue
            if start < other_end and other_start < end:
                raise ValueError(f"Пересекаются замены: {(start, end)} и {(other_start, other_end)}")
    output = source
    for start, end, replacement in replacements:
        output = output[:start] + replacement + output[end:]

    # Add a compact map at the start of the dispatcher without changing the
    # order in which existing variables are calculated.
    output = (
        "{{# ------------------------------------------------------------------ #}}\n"
        "{{# Модульный диспетчер Telegram. Команды и состояния вынесены в отдельные #}}\n"
        "{{# шаблоны tg_*. Исходная логика и порядок проверок сохранены. #}}\n"
        "{{# ------------------------------------------------------------------ #}}\n\n"
        + output
    )
    return output, specs, manifest


def validate_generated(output: str, specs: Iterable[TemplateSpec], generated_files: dict[str, str]) -> list[str]:
    problems: list[str] = []
    ids = {spec.template_id for spec in specs}
    for template_id, content in {"telegram_bot": output, **generated_files}.items():
        try:
            lex(content)
        except ValueError as error:
            problems.append(f"{template_id}: {error}")
        for referenced in re.findall(r"tpl\.id\(['\"]([^'\"]+)['\"]\)", content):
            if referenced.startswith("tg_") and referenced not in ids and referenced not in {"tg_broadcast"}:
                problems.append(f"{template_id}: нет шаблона {referenced}")
    if len(ids) != len(specs):
        problems.append("Обнаружены повторяющиеся ID шаблонов")
    return problems


README = r"""# Модульный Telegram-бот SHM 3.15.0 для vBios

## Что изменено

- Команды и обработчики состояний вынесены из монолитного `telegram_bot` в отдельные шаблоны `tg_*`.
- Каждый дочерний шаблон получает данные через `tpl.id(...).parse('vars', my_vars)`.
- Общие макросы и блоки копируются только в те шаблоны, где они реально используются.
- Фоновая Telegram-рассылка (`BOT_BROADCAST`) ставит персональные задачи каждому Telegram-пользователю и не сохраняет сообщение как новость личного кабинета.
- Рассылка обрабатывается страницами, чтобы не создавать тысячи задач в одном webhook-запросе.
- Для отдельной новости кабинета используется собственный шаблон `cabinet_broadcast_news`.

## Важное ограничение

Ветка состояния `awaiting_receipt` оставлена в основном диспетчере: она проверяет `tg.response.ok` сразу после отправки. У дочернего шаблона `tg_api` только формирует JSON, а фактическая отправка выполняется после возврата в диспетчер. Если перенести эту ветку без изменения транспортного API, проверка результата Telegram перестанет работать.

## Установка

1. Откройте раздел шаблонов SHM и создайте шаблон с ID `telegram_broadcast`.
2. Вставьте содержимое файла `telegram_broadcast.tt` и сохраните шаблон.
3. Создайте шаблон `telegram_bot` и вставьте в него содержимое `telegram_bot.tt`.
4. По файлу `manifest.json` создайте все шаблоны вида `tg_*`. Тексты находятся в каталоге `commands/`. ID шаблона должен совпадать с полем `id`, а не с именем файла.
5. Убедитесь, что в SHM уже существуют подключаемые шаблоны `start`, `profile`, `pays`, `manage_services`, `ref_bonus`, `pricelist_test`, `checkpay`, если соответствующие команды используются.
6. Если раньше сценарий рассылки сохранял новость кабинета, отключите этот отдельный вызов. Обычная рассылка Telegram больше не создаёт новость кабинета автоматически.
7. В настройках профиля Telegram укажите ID шаблона `telegram_bot` для входящих команд и `telegram_broadcast` для событий рассылки.
8. Проверьте `/start`, `/service`, `/tickets`, `/profile`, `/svc_addons` и обработку ожидаемого ввода.
9. Отправьте тестовую рассылку на небольшой группе пользователей и проверьте статусы дочерних задач `BOT_BROADCAST_RECIPIENT`.

## Как передаются переменные

Родительский диспетчер формирует `my_vars` перед вызовом дочернего шаблона:

```tt
{{ my_vars = {
    args = args
    cmd = cmd
    message = message
} }}
{{ tpl.id('tg_001_start').parse('vars', my_vars) }}
```

Внутри дочернего шаблона значения доступны как `args`, `cmd`, `message`. Встроенные `user`, `config`, `tpl`, `cache`, `tg_api` подставляет `Core::Template`.

## Как менять команды

Найдите команду в `manifest.json` по полю `condition` или `title`, откройте соответствующий файл в `commands/` и измените только его. После изменения не нужно копировать весь `telegram_bot`.

Если новый обработчик использует общий макрос, скопируйте его определение в начало этого же дочернего шаблона. Шаблоны выполняются независимо и не наследуют `MACRO`/`BLOCK` из родителя.

## Рассылка

Диспетчер `BOT_BROADCAST` получает `broadcast_batch_id`. Он читает пользователей страницами, создаёт задачи `BOT_BROADCAST_RECIPIENT` с `queue_id` очереди и после последней страницы завершается. Дочерняя задача рендерит `telegram_broadcast.tt` и отправляет JSON-действие Telegram.

Для фото с подписью длиннее 1024 символов шаблон формирует два действия: `sendPhoto` без подписи и `sendMessage` с полным текстом.
"""


def main() -> None:
    parser = argparse.ArgumentParser(description="Разложить Telegram-бота SHM на отдельные шаблоны")
    parser.add_argument("--source", required=True, help="Исходный монолитный шаблон")
    parser.add_argument("--output", required=True, help="Каталог для сгенерированных шаблонов")
    args = parser.parse_args()

    source_path = Path(args.source)
    output_dir = Path(args.output)
    source = source_path.read_text(encoding="utf-8")
    output, specs, manifest = split_bot(source)

    commands_dir = output_dir / "commands"
    commands_dir.mkdir(parents=True, exist_ok=True)
    source_defs = definitions(lex(source), source)
    generated_files = {
        spec.template_id: render_template(spec, source_defs)
        for spec in specs
    }

    # Remove stale generated tg_* files from previous runs.
    expected_names = {f"{spec.template_id}.tt" for spec in specs}
    for old in commands_dir.glob("tg_*.tt"):
        if old.name not in expected_names:
            old.unlink()

    for template_id, content in generated_files.items():
        (commands_dir / f"{template_id}.tt").write_text(content, encoding="utf-8")

    (output_dir / "telegram_bot.tt").write_text(output.rstrip() + "\n", encoding="utf-8")
    (output_dir / "manifest.json").write_text(
        json.dumps(sorted(manifest, key=lambda item: item["id"]), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    (output_dir / "README.md").write_text(README, encoding="utf-8")

    problems = validate_generated(output, specs, generated_files)
    # Allow the explicit external templates already used by the bot.
    problems = [
        problem for problem in problems
        if not any(problem.endswith(f"нет шаблона {name}") for name in EXTERNAL_TEMPLATES)
    ]
    if problems:
        raise SystemExit("Ошибки сборки:\n- " + "\n- ".join(problems))

    print(f"Создано шаблонов: {len(specs)}")
    print(f"Основной диспетчер: {output_dir / 'telegram_bot.tt'}")
    print(f"Каталог команд: {commands_dir}")
    print(f"Манифест: {output_dir / 'manifest.json'}")


if __name__ == "__main__":
    main()
