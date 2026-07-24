import { writeFile } from 'node:fs/promises';

const DEBUG_URL = 'http://127.0.0.1:9223';
const TARGET_PATH = '/atlas/workflow/designer';
const args = process.argv.slice(2);
const argument = (name, fallback = '') => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : fallback;
};
const mode = process.argv.includes('--hydrated')
    ? 'hydrated'
    : 'fresh';
const activityFilter = argument('--activity');
const scenario = argument('--scenario');
const includeDomAudit = process.argv.includes('--dom-audit');
const includeModalAudit = process.argv.includes('--modal-audit');
const OUTPUT = argument(
    '--output',
    mode === 'hydrated'
        ? 'clm-hydrated-steps.capture.json'
        : 'clm-fresh-steps.capture.json'
);
const delay = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds));

const targetResponse = await fetch(`${DEBUG_URL}/json/list`);
const targets = await targetResponse.json();
const target = targets.find(
    (candidate) =>
        candidate.type === 'page' &&
        candidate.url.includes(TARGET_PATH) &&
        candidate.webSocketDebuggerUrl
);
if (!target) {
    throw new Error('No authenticated CLM designer tab was found.');
}

const socket = new WebSocket(target.webSocketDebuggerUrl);
let commandId = 0;
const pending = new Map();
const command = (method, params = {}) =>
    new Promise((resolve, reject) => {
        const id = ++commandId;
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
    });

socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) return;
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) {
        request.reject(new Error(message.error.message));
    } else {
        request.resolve(message.result);
    }
});
await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
});

const evaluate = async (expression) => {
    const result = await command('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
    });
    if (result.exceptionDetails) {
        throw new Error(
            result.exceptionDetails.exception?.description ||
                result.exceptionDetails.text
        );
    }
    return result.result.value;
};

const getPaperObjectId = async (sizeExpression) => {
    const handler = await command('Runtime.evaluate', {
        expression: `(() => {
            const element = [...document.querySelectorAll('.joint-paper')]
                .find((candidate) => ${sizeExpression});
            const key = Object.getOwnPropertyNames(element)
                .find((name) => name.startsWith('jQuery'));
            return element[key].events.mousedown[0].handler;
        })()`,
    });
    const properties = await command('Runtime.getProperties', {
        objectId: handler.result.objectId,
    });
    return properties.internalProperties.find(
        ({ name }) => name === '[[BoundThis]]'
    ).value.objectId;
};

await evaluate(`(() => {
    [...document.querySelectorAll('button')]
        .find((element) => element.textContent.trim() === 'Steps')
        ?.click();
    return true;
})()`);
await delay(100);

const mainPaper = await getPaperObjectId(
    "candidate.getBoundingClientRect().width > 1000"
);
const stencilPaper = await getPaperObjectId(
    "candidate.getBoundingClientRect().width < 500 && candidate.getBoundingClientRect().height > 1000"
);
const stencilResult = await command('Runtime.callFunctionOn', {
    objectId: stencilPaper,
    functionDeclaration:
        'function() { return this.model.toJSON().cells; }',
    returnByValue: true,
});
const stencilCells = stencilResult.result.value;
const captures = {};
const failures = [];

for (const stencilCell of stencilCells) {
    const { activityName, id: stencilId } = stencilCell;
    if (!activityName || !stencilId) continue;
    if (activityFilter && activityName !== activityFilter) continue;

    try {
        const rect = await evaluate(`(() => {
            const element = document.querySelector(
                '[model-id="${stencilId}"]'
            );
            if (!element) return null;
            element.scrollIntoView({ block: 'center' });
            const bounds = element.getBoundingClientRect();
            return {
                x: bounds.x + bounds.width / 2,
                y: bounds.y + bounds.height / 2,
            };
        })()`);
        if (!rect) throw new Error('Stencil element was not rendered.');
        await delay(35);

        await command('Input.dispatchMouseEvent', {
            type: 'mouseMoved',
            x: rect.x,
            y: rect.y,
        });
        await command('Input.dispatchMouseEvent', {
            type: 'mousePressed',
            x: rect.x,
            y: rect.y,
            button: 'left',
            buttons: 1,
            clickCount: 1,
        });
        for (const [x, y] of [
            [300, rect.y],
            [420, 500],
            [600, 500],
            [800, 500],
        ]) {
            await command('Input.dispatchMouseEvent', {
                type: 'mouseMoved',
                x,
                y,
                button: 'left',
                buttons: 1,
            });
        }
        await command('Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            x: 800,
            y: 500,
            button: 'left',
            buttons: 0,
            clickCount: 1,
        });
        await delay(45);

        const captured = await command('Runtime.callFunctionOn', {
            objectId: mainPaper,
            functionDeclaration: `function() {
                const matches = this.model.toJSON().cells
                    .filter((cell) => cell.activityName === ${JSON.stringify(activityName)});
                return matches[matches.length - 1];
            }`,
            returnByValue: true,
        });
        const model = captured.result.value;
        if (!model) throw new Error('No dropped model was created.');
        if (mode === 'hydrated') {
            await evaluate(`(() => {
                const element = document.querySelector(
                    '[model-id="${model.id}"]'
                );
                if (!element) return false;
                const bounds = element.getBoundingClientRect();
                const eventOptions = {
                    bubbles: true,
                    clientX: bounds.x + bounds.width / 2,
                    clientY: bounds.y + bounds.height / 2,
                    button: 0,
                };
                element.dispatchEvent(
                    new MouseEvent('mousedown', eventOptions)
                );
                element.dispatchEvent(
                    new MouseEvent('mouseup', eventOptions)
                );
                return true;
            })()`);
            await delay(65);
            if (
                scenario === 'compare-new-document' &&
                activityName === 'CompareDocumentVersionsActivity'
            ) {
                await evaluate(`(() => {
                    const input = document.querySelector(
                        'input[name="resultDocumentTypeProperty"][value="New Document"]'
                    );
                    if (!input) {
                        throw new Error(
                            'The new-document comparison option is unavailable.'
                        );
                    }
                    input.click();
                    input.dispatchEvent(
                        new Event('change', { bubbles: true })
                    );
                    return true;
                })()`);
                await delay(150);
            }
            if (
                scenario === 'expression-notification-body'
            ) {
                await evaluate(`(async () => {
                    const button = document.querySelector(
                        'button[id^="modalRedactorExpressionBuildernotificationBody"]'
                    );
                    if (!button) {
                        throw new Error(
                            'The notification-body expression builder is unavailable.'
                        );
                    }
                    button.click();
                    await new Promise((resolve) =>
                        setTimeout(resolve, 100)
                    );
                    const expressionModel = monaco.editor
                        .getModels()
                        .find(
                            (model) =>
                                model.getModeId?.() === 'csharp'
                        );
                    expressionModel.setValue(
                        'return "DSDEBUG_EXPRESSION_PARITY";'
                    );
                    const container =
                        document.querySelector(
                            '#expressionContainer'
                        );
                    angular
                        .element(container)
                        .scope()
                        .expressionCtrlr.model.buttons.save();
                    return true;
                })()`);
                await delay(250);
            }
            const modalAudit = includeModalAudit
                ? await evaluate(`(async () => {
                      const inspector =
                          document.querySelector('#inspector-container');
                      if (!inspector) return [];
                      const candidates = [
                          ...inspector.querySelectorAll(
                              'input[type="text"], input[role="combobox"], textarea, [role="combobox"], button'
                          )
                      ].filter((element) => {
                          const bounds = element.getBoundingClientRect();
                          if (
                              bounds.x <= 950 ||
                              bounds.width <= 0 ||
                              bounds.height <= 0 ||
                              element.disabled
                          ) {
                              return false;
                          }
                          const text = (
                              element.innerText ||
                              element.title ||
                              ''
                          ).trim();
                          return ![
                              'Information',
                              'Export',
                              'Save your changes',
                              'Create and publish versions',
                              'Import',
                              'Delete',
                              'Add',
                              'ADD REMINDER',
                              'Add time increment',
                              'Pop Out',
                          ].includes(text);
                      });
                      const visibleOverlays = () =>
                          [
                              ...document.querySelectorAll(
                                  '[role="dialog"], [role="listbox"], [role="menu"], .modal'
                              )
                          ].filter((element) => {
                              const bounds =
                                  element.getBoundingClientRect();
                              return (
                                  bounds.width > 0 &&
                                  bounds.height > 0
                              );
                          });
                      const results = [];
                      for (
                          let index = 0;
                          index < candidates.length;
                          index += 1
                      ) {
                          const candidate = candidates[index];
                          if (!candidate.isConnected) continue;
                          const before = new Set(visibleOverlays());
                          const beforeText = document.body.innerText;
                          candidate.click();
                          candidate.dispatchEvent(
                              new Event('change', { bubbles: true })
                          );
                          await new Promise((resolve) =>
                              setTimeout(resolve, 90)
                          );
                          const overlays = visibleOverlays().filter(
                              (element) => !before.has(element)
                          );
                          const afterText = document.body.innerText;
                          if (
                              overlays.length > 0 ||
                              afterText !== beforeText
                          ) {
                              results.push({
                                  trigger: {
                                      tag: candidate.tagName,
                                      name:
                                          candidate.getAttribute(
                                              'name'
                                          ) || '',
                                      role:
                                          candidate.getAttribute(
                                              'role'
                                          ) || '',
                                      id: candidate.id || '',
                                      placeholder:
                                          candidate.getAttribute(
                                              'placeholder'
                                          ) || '',
                                      text: (
                                          candidate.innerText ||
                                          candidate.title ||
                                          ''
                                      )
                                          .trim()
                                          .slice(0, 240),
                                      html: candidate.outerHTML.slice(
                                          0,
                                          900
                                      ),
                                  },
                                  overlays: overlays.map(
                                      (element) => ({
                                          text: (
                                              element.innerText || ''
                                          )
                                              .trim()
                                              .slice(0, 8000),
                                          html: element.outerHTML.slice(
                                              0,
                                              8000
                                          ),
                                          controls: [
                                              ...element.querySelectorAll(
                                                  'input, textarea, button, [role="option"], [role="tab"]'
                                              )
                                          ].map((control) => ({
                                              tag: control.tagName,
                                              name:
                                                  control.getAttribute(
                                                      'name'
                                                  ) || '',
                                              type:
                                                  control.getAttribute(
                                                      'type'
                                                  ) || '',
                                              value:
                                                  control.value ?? '',
                                              text: (
                                                  control.innerText ||
                                                  control.title ||
                                                  ''
                                              )
                                                  .trim()
                                                  .slice(0, 500),
                                              placeholder:
                                                  control.getAttribute(
                                                      'placeholder'
                                                  ) || '',
                                          })),
                                      })
                                  ),
                                  addedText: afterText
                                      .replace(beforeText, '')
                                      .trim()
                                      .slice(0, 8000),
                              });
                          }
                          document.dispatchEvent(
                              new KeyboardEvent('keydown', {
                                  key: 'Escape',
                                  code: 'Escape',
                                  keyCode: 27,
                                  which: 27,
                                  bubbles: true,
                              })
                          );
                          await new Promise((resolve) =>
                              setTimeout(resolve, 45)
                          );
                      }
                      return results;
                  })()`)
                : [];
            const hydrated = await command(
                'Runtime.callFunctionOn',
                {
                    objectId: mainPaper,
                    functionDeclaration: `function() {
                        return this.model.getCell(${JSON.stringify(model.id)}).toJSON();
                    }`,
                    returnByValue: true,
                }
            );
            const controls = await evaluate(`(() => ({
                text: document.body.innerText.slice(-7000),
                expressionControls: [
                    ...document.querySelectorAll(
                        '[title="Expression Builder"], .expressionLabelIcon'
                    )
                ]
                    .filter((element) => {
                        const bounds = element.getBoundingClientRect();
                        return (
                            bounds.x > 950 &&
                            bounds.width > 0 &&
                            bounds.height > 0
                        );
                    })
                    .map((element) => {
                        let ancestor = element;
                        const ancestry = [];
                        for (
                            let depth = 0;
                            ancestor && depth < 7;
                            depth += 1, ancestor = ancestor.parentElement
                        ) {
                            ancestry.push({
                                tag: ancestor.tagName,
                                id: ancestor.id || '',
                                name:
                                    ancestor.getAttribute('name') || '',
                                classes:
                                    typeof ancestor.className ===
                                    'string'
                                        ? ancestor.className
                                        : '',
                                ngModel:
                                    ancestor.getAttribute('ng-model') ||
                                    '',
                                ngClick:
                                    ancestor.getAttribute('ng-click') ||
                                    '',
                                text: (
                                    ancestor.innerText || ''
                                )
                                    .trim()
                                    .slice(0, 240),
                            });
                        }
                        return { ancestry };
                    }),
                controls: [
                    ...document.querySelectorAll(
                        'input, textarea, button, [role="combobox"]'
                    )
                ]
                    .filter((element) => {
                        const bounds = element.getBoundingClientRect();
                        return (
                            bounds.x > 950 &&
                            bounds.width > 0 &&
                            bounds.height > 0
                        );
                    })
                    .map((element) => ({
                        tag: element.tagName,
                        type: element.type || '',
                        name: element.name || '',
                        value: element.value,
                        checked: element.checked,
                        required: element.required,
                        disabled: element.disabled,
                        placeholder: element.placeholder || '',
                        title: element.getAttribute('title') || '',
                        ariaLabel:
                            element.getAttribute('aria-label') || '',
                        className:
                            typeof element.className === 'string'
                                ? element.className
                                : '',
                        html: ${includeDomAudit ? "element.outerHTML.slice(0, 1200)" : "''"},
                        text: (
                            element.innerText ||
                            element.getAttribute('title') ||
                            ''
                        ).trim(),
                    })),
            }))()`);
            captures[activityName] = {
                model: hydrated.result.value,
                modalAudit,
                ...controls,
            };
        } else {
            captures[activityName] = model;
        }

        await command('Runtime.callFunctionOn', {
            objectId: mainPaper,
            functionDeclaration: `function() {
                this.model.getCell(${JSON.stringify(model.id)})?.remove();
                return true;
            }`,
            returnByValue: true,
        });
    } catch (error) {
        failures.push({
            activityName,
            message: error.message,
        });
    }
}

await writeFile(
    OUTPUT,
    `${JSON.stringify(
        {
            format: `dsdebug.clm-${mode}-steps`,
            version: 1,
            activities: captures,
            failures,
        },
        null,
        2
    )}\n`,
    'utf8'
);
console.log(
    JSON.stringify(
        {
            output: OUTPUT,
            activityCount: Object.keys(captures).length,
            failures,
        },
        null,
        2
    )
);
socket.close();
