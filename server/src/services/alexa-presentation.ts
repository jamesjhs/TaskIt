import { randomUUID } from 'crypto';
import { HandlerInput } from 'ask-sdk-core';
import { AlexaDialogue } from './alexa-dialogue';

export const escapeAlexa = (text: string) => text.replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));
export interface ScreenAction { label: string; action: string; taskId?: string }

// Text is passed through a datasource, never interpolated into an APL expression.
export function present(input: HandlerInput, state: AlexaDialogue, text: string, actions: ScreenAction[] = []): void {
  input.responseBuilder.withSimpleCard('TaskWhack', text.slice(0, 6000));
  delete state.presentation;
  if (!input.requestEnvelope.context.System.device?.supportedInterfaces?.['Alexa.Presentation.APL']) return;
  const token = randomUUID();
  state.presentation = { token, actions: actions.map(a => `${a.action}:${a.taskId || ''}`) };
  input.responseBuilder.addDirective({ type: 'Alexa.Presentation.APL.RenderDocument', token,
    document: { type: 'APL', version: '1.8', theme: 'dark', mainTemplate: { parameters: ['taskwhack'], items: [{
      type: 'Container', width: '100vw', height: '100vh', padding: '4vw', items: [
        { type: 'ScrollView', width: '100%', grow: 1, shrink: 1, item: { type: 'Text', width: '100%', text: '${taskwhack.text}', fontSize: '24dp' } },
        { type: 'Sequence', width: '100%', height: '45vh', data: '${taskwhack.actions}', numbered: false,
          items: [{ type: 'TouchWrapper', width: '100%', minHeight: '64dp', onPress: [{ type: 'SendEvent',
            arguments: ['${taskwhack.token}', '${data.action}', '${data.taskId}'] }],
            item: { type: 'Text', width: '100%', text: '${data.label}', padding: '12dp', fontSize: '24dp' } }] },
      ],
    }] } },
    datasources: { taskwhack: { token, text: escapeAlexa(text.slice(0, 6000)),
      actions: actions.map(a => ({ ...a, taskId: a.taskId || '', label: escapeAlexa(a.label) })) } },
  });
}
