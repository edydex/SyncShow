'use strict';

// What starting the screens would do, for libre.show's window: which TV shows which language, what
// is in the way, and the exact request the desktop's Start takes. These are the classic panel's
// rules (getReadinessState and launchStartAttempt in src/renderer/app.js) with the same helpers,
// so a service starts on the same TVs whichever window started it.

const routing = require('../../renderer/service-screen-routing');
const outputPlan = require('../../renderer/service-output-plan');
const omission = require('../../renderer/screen-omission');
const presentationMode = require('../../renderer/presentation-mode');

const SCREEN_NAMES = { english: 'English', russian: 'Russian', media: 'Stage-Facing' };

function decisionSourceRole(output, decision) {
  if (!decision || decision.mode === 'disabled') return null;
  return decision.mode === 'direct' ? output.expectedRole : decision.sourceRole;
}

function isEditableOutputRoute(output) {
  return output.mode === 'role'
    && output.renderer === 'slides'
    && output.sourceOutputId === null
    && output.sourceRoleId === output.expectedRoleId;
}

/**
 * @param {object} input
 * @param {object} input.profile the venue profile (inputRoles, outputs, transition, singer)
 * @param {object[]} input.displays the connected screens (as app:getState lists them)
 * @param {object} input.presentations { [roleId]: { loaded, slideCount, presentationScreenId } | null }
 * @param {object|null} input.presentationScreens the service's screens ({ screenIds })
 * @param {string} input.loadMode 'syncshow' (a service) or 'pptx' (PowerPoint presentations)
 * @param {string[]} [input.leftOutScreenIds] screens left out for this run
 * @param {boolean} [input.testOutput] every screen on the demo monitor
 * @param {object} [input.testOutputSettings] { enabled, displayId }
 * @param {string} [input.mode] 'auto' | 'single' | 'configured'
 * @param {string} [input.singleRoleId] on one TV: which language
 * @param {object} [input.serviceOutputDecisions] per-output choices for this service
 */
function planShowStart(input) {
  const profile = input.profile || {};
  const displays = Array.isArray(input.displays) ? input.displays : [];
  const presentations = input.presentations || {};
  const loadMode = input.loadMode === 'pptx' ? 'pptx' : 'syncshow';
  const testOutput = input.testOutput === true;
  const choice = ['auto', 'single', 'configured'].includes(input.mode) ? input.mode : 'auto';
  const serviceOutputDecisions = input.serviceOutputDecisions || {};
  const presentationScreens = loadMode === 'syncshow' ? input.presentationScreens || null : null;
  const external = presentationMode.externalDisplays(displays);

  // Once enough TVs are connected, every screen the service uses is included again.
  let leftOut = Array.isArray(input.leftOutScreenIds) ? input.leftOutScreenIds : [];
  if (leftOut.length && presentationScreens && external.length >= presentationScreens.screenIds.length) leftOut = [];
  leftOut = presentationScreens ? omission.cleanLeftOut(presentationScreens, leftOut) : [];
  const runScreens = presentationScreens ? omission.withoutScreens(presentationScreens, leftOut) : null;
  const missingScreens = testOutput ? 0 : omission.missingScreenCount(runScreens, external.length);
  const missingSelectedRoles = (runScreens?.screenIds || []).filter(id => !Object.values(presentations)
    .some(presentation => presentation?.loaded && presentation.presentationScreenId === id));
  const singleScreen = !testOutput && presentationMode.presentationMode(displays, choice) === 'single';
  const allowStage = Boolean(loadMode === 'syncshow' && presentationScreens);
  const selectedRoles = routing.selectedRoles(profile.inputRoles || [], presentations, runScreens);
  const singleRoles = presentationMode.singleScreenRoles(selectedRoles, presentations, profile.outputs, { allowStage })
    .filter(role => presentations[role.id]?.loaded);

  let outputs;
  if (singleScreen) {
    const role = singleRoles.find(item => item.id === input.singleRoleId) || singleRoles[0];
    outputs = external.length && role
      ? [presentationMode.singleScreenOutput({ roleId: role.id, displayId: external[0].id, displays, roles: selectedRoles, presentations, allowStage, outputs: profile.outputs })]
      : [];
  } else {
    const siblings = (profile.outputs || []).filter(item => item.enabled);
    const configured = routing.enabledOutputs(profile.outputs || [], presentations, runScreens).map(output => {
      const display = outputPlan.resolveOutputDisplay(output, displays, siblings);
      return {
        id: output.id,
        name: output.name,
        kind: output.kind,
        enabled: true,
        expectedRole: output.expectedRoleId,
        displayId: display?.id ?? null,
        usesOperatorDisplay: display?.isControl === true,
        hasUnsupportedProfileRoute: !isEditableOutputRoute(output),
        operatorPreview: output.operatorPreview
      };
    });
    outputs = routing.presentationOutputs(configured, presentations, runScreens, displays, choice === 'auto');
    // A service without its own screen choice, on a computer not yet told which TV is which: as in
    // Automatic, each screen without a TV takes the next free one (Start then remembers it).
    if (!runScreens && choice === 'auto' && !testOutput) {
      const used = new Set(outputs.filter(output => output.displayId !== null && !output.usesOperatorDisplay).map(output => String(output.displayId)));
      outputs = outputs.map(output => {
        if (output.displayId !== null && !output.usesOperatorDisplay) return output;
        const free = external.find(display => !used.has(String(display.id)));
        if (!free) return output;
        used.add(String(free.id));
        return { ...output, displayId: free.id, usesOperatorDisplay: false };
      });
    }
  }

  const decisionFor = output => {
    if (singleScreen) return { mode: 'direct' };
    const decision = outputPlan.resolveDecision(output, presentations, serviceOutputDecisions);
    if (!decision || decision.mode === 'disabled') return decision;
    return presentations[decisionSourceRole(output, decision)]?.loaded ? decision : null;
  };
  const routes = outputs.map(output => ({ output, decision: decisionFor(output) }));
  const activeRoutes = routes.filter(route => route.decision?.mode !== 'disabled');
  const activeOutputs = activeRoutes.map(route => route.output);
  const missingDisplays = testOutput ? [] : activeOutputs.filter(output => output.displayId === null);
  const operatorDisplayOutputs = testOutput ? [] : activeOutputs.filter(output => output.usesOperatorDisplay);
  const unsupportedProfileRoutes = activeOutputs.filter(output => output.hasUnsupportedProfileRoute);
  const assignments = activeOutputs.filter(output => output.displayId !== null).map(output => output.displayId);
  const hasDisplayConflict = !testOutput && new Set(assignments).size !== assignments.length;
  const directRoles = [...new Set(activeRoutes.map(route => decisionSourceRole(route.output, route.decision)).filter(role => role && presentations[role]?.loaded))];
  const directCounts = directRoles.map(role => presentations[role].slideCount || 0);
  const slideCountsMatch = new Set(directCounts).size <= 1;
  const needsChoices = activeRoutes.filter(route => route.decision === null).map(route => route.output);

  const issues = [];
  for (const id of missingSelectedRoles) issues.push(`The ${SCREEN_NAMES[id] || id} screen is not set up on this computer. Turn it on in Settings → Screens, or change the service’s screens.`);
  const demoTarget = displays.find(display => String(display.id) === String(input.testOutputSettings?.displayId) && !display.isControl);
  const demoReady = !testOutput || (input.testOutputSettings?.enabled === true && Boolean(demoTarget));
  if (!demoReady) issues.push('Choose a connected demo screen in Settings → Screens.');
  if (missingScreens) issues.push(`This service uses ${runScreens.screenIds.length} screens, but ${external.length} ${external.length === 1 ? 'TV is' : 'TVs are'} connected.`);
  if (singleScreen && external.length === 0) issues.push('Connect a TV or projector.');
  if (singleScreen && singleRoles.length === 0) issues.push('There is nothing to show on one screen.');
  if (!singleScreen && outputs.length === 0) issues.push('Choose at least one screen in Settings → Screens.');
  if (outputs.length > 0 && activeOutputs.length === 0) issues.push('Use at least one screen for this service.');
  if (!slideCountsMatch) issues.push(`The presentations have different slide counts: ${directRoles.map(role => `${role} ${presentations[role].slideCount}`).join(', ')}.`);
  if (hasDisplayConflict) issues.push('Two screens are set to the same TV. Choose a different TV for each in Settings → Screens.');
  for (const output of operatorDisplayOutputs) issues.push(`${output.name} is set to this computer’s own screen. Choose a TV in Settings → Screens.`);
  for (const output of unsupportedProfileRoutes) issues.push(`${output.name} uses an older screen setup. Set it again in Settings → Screens.`);
  for (const output of missingDisplays) issues.push(`${output.name} needs a connected TV.`);

  const ready = demoReady && activeOutputs.length > 0
    && (testOutput || !runScreens || external.length >= runScreens.screenIds.length)
    && missingSelectedRoles.length === 0 && slideCountsMatch && !hasDisplayConflict
    && operatorDisplayOutputs.length === 0 && unsupportedProfileRoutes.length === 0 && missingDisplays.length === 0;

  const decisions = {};
  for (const route of routes) {
    if (route.decision) decisions[route.output.id] = { mode: route.decision.mode, ...(route.decision.sourceRole ? { sourceRole: route.decision.sourceRole } : {}) };
  }
  const loadedRoles = Object.keys(presentations).filter(role => presentations[role]?.loaded && presentations[role].slideCount > 0);
  const singerRole = profile.singer?.fallbackSourceRoleId;
  const preferredTimelineRoleId = singleScreen ? outputs[0]?.expectedRole || loadedRoles[0] : loadedRoles.includes(singerRole) ? singerRole : loadedRoles[0];

  return {
    ready: ready && needsChoices.length === 0,
    issues,
    singleScreen,
    singleRoles: singleRoles.map(role => ({ id: role.id, name: role.name || role.label || role.id })),
    externalCount: external.length,
    screens: runScreens?.screenIds || [],
    leftOutScreenIds: leftOut,
    missingScreens,
    suggestedLeftOut: missingScreens && presentationScreens ? omission.suggestLeftOut(presentationScreens, missingScreens) : [],
    outputs: outputs.map(output => ({ id: output.id, name: output.name, expectedRole: output.expectedRole, displayId: output.displayId, decision: decisions[output.id] || null })),
    needsChoices: needsChoices.map(output => ({ id: output.id, name: output.name, expectedRole: output.expectedRole })),
    request: {
      sourceMode: loadMode,
      testOutput,
      previewOnly: false,
      outputs,
      decisions,
      preferredTimelineRoleId,
      settings: {
        fadeDuration: Number.isFinite(profile.transition?.fadeDurationMs) ? profile.transition.fadeDurationMs : 300,
        syncMode: profile.transition?.syncMode === true,
        singerFontSize: profile.singer?.fontSizePx || 36,
        singerCharLimit: profile.singer?.charLimit || 70,
        singerTextPadding: profile.singer?.textPaddingPx ?? 4
      }
    }
  };
}

module.exports = { planShowStart };
