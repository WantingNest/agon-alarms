"""Builds the unsigned 'AgonWeekly' Shortcut (the file name IS the shortcut's name on iPhone).

Input from Agōn, one line per alarm:  17:59|Agōn: Time for leg day|mwf
 1. remember the current "Agōn:" alarms   2. add the new repeating ones   3. delete the remembered ones
New alarms come before the delete, so a refused delete can never leave the user with nothing.
iPhone identifiers (com.apple.mobiletimer) follow real device exports; com.apple.clock is the Mac name.
"""
import plistlib, uuid

U = lambda: str(uuid.uuid4()).upper()
ref = lambda uid, name: {'OutputUUID': uid, 'Type': 'ActionOutput', 'OutputName': name}
att = lambda v: {'Value': v, 'WFSerializationType': 'WFTextTokenAttachment'}
tok = lambda v: {'Value': {'attachmentsByRange': {'{0, 1}': v}, 'string': '\ufffc'}, 'WFSerializationType': 'WFTextTokenString'}
var = lambda v: {'Type': 'Variable', 'Variable': att(v)}
INPUT = {'Type': 'ExtensionInput'}
A = []


def act(ident, **p):
    A.append({'WFWorkflowActionIdentifier': ident, 'WFWorkflowActionParameters': p})


def clock(intent, **extra):
    return {'AppIntentIdentifier': intent, 'BundleIdentifier': 'com.apple.mobiletimer', 'Name': 'Clock',
            'TeamIdentifier': '0000000000', **extra}


def cond(group, mode, **p):
    act('is.workflow.actions.conditional', GroupingIdentifier=group, WFControlFlowMode=mode, **p)


def alert(title, msg):
    act('is.workflow.actions.alert', WFAlertActionTitle=title, WFAlertActionMessage=msg, WFAlertActionCancelButtonShown=False)


MT = 'com.apple.mobiletimer-framework.MobileTimerIntents.'
D = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
SETS = {'daily': D, 'weekdays': D[:5], 'weekend': D[5:], 'mwf': [D[0], D[2], D[4]], 'tth': [D[1], D[3]], **{d[:3]: [d] for d in D}}

has = U()
cond(has, 0, WFInput=var(INPUT), WFCondition=100)

old = U()
act(MT + 'MTGetAlarmsIntent', UUID=old, ShowWhenRun=False,
    AppIntentDescriptor=clock('AlarmEntity', ActionRequiresAppInstallation=True),
    WFContentItemFilter={'WFSerializationType': 'WFContentPredicateTableTemplate', 'Value': {
        'WFActionParameterFilterPrefix': 1, 'WFContentPredicateBoundedDate': False,
        'WFActionParameterFilterTemplates': [{'Operator': 99, 'Property': 'label', 'Removable': True,
                                              'Values': {'String': 'Agōn:', 'Unit': 4}}]}})
act('is.workflow.actions.setvariable', WFVariableName='Old alarms', WFInput=att(ref(old, 'Alarm')))

lines, loop, g, parts, t, n, d = (U() for _ in range(7))
act('is.workflow.actions.text.split', UUID=lines, WFTextSeparator='New Lines', text=tok(INPUT))
act('is.workflow.actions.repeat.each', GroupingIdentifier=g, WFControlFlowMode=0, WFInput=att(ref(lines, 'Split Text')))
act('is.workflow.actions.text.split', UUID=parts, WFTextSeparator='Custom', WFTextCustomSeparator='|',
    text=tok({'Type': 'Variable', 'VariableName': 'Repeat Item'}))
act('is.workflow.actions.getitemfromlist', UUID=t, WFItemSpecifier='First Item', WFInput=att(ref(parts, 'Split Text')))
act('is.workflow.actions.getitemfromlist', UUID=n, WFItemSpecifier='Item At Index', WFItemIndex='2', WFInput=att(ref(parts, 'Split Text')))
act('is.workflow.actions.getitemfromlist', UUID=d, WFItemSpecifier='Last Item', WFInput=att(ref(parts, 'Split Text')))
for code, days in SETS.items():
    c = U()
    cond(c, 0, WFInput=var(ref(d, 'Item from List')), WFCondition=4, WFConditionalActionString=code)
    act(MT + 'MTCreateAlarmIntent', UUID=U(), AppIntentDescriptor=clock('CreateAlarmIntent'),
        dateComponents=tok(ref(t, 'Item from List')), name=tok(ref(n, 'Item from List')), label=tok(ref(n, 'Item from List')),
        repeats=[{'identifier': x, 'value': x, 'title': {'key': x.capitalize()}, 'subtitle': {'key': x.capitalize()}} for x in days],
        allowsSnooze=True, OpenWhenRun=False, ShowWhenRun=False)
    cond(c, 2, UUID=U())
act('is.workflow.actions.repeat.each', GroupingIdentifier=g, WFControlFlowMode=2, UUID=U())

OLD = {'Type': 'Variable', 'VariableName': 'Old alarms'}
o = U()
cond(o, 0, WFInput=var(OLD), WFCondition=100)
act('com.apple.mobiletimer.DeleteAlarmIntent', UUID=U(), AppIntentDescriptor=clock('DeleteAlarmIntent'), entities=att(OLD), ShowWhenRun=False)
cond(o, 2, UUID=U())
alert('Agōn', 'Your weekly alarms are set. You can see them in the Clock app.')

cond(has, 1)
alert('Agōn', 'Start this from Agōn: open Alarms, then tap "Set my weekly alarms".')
cond(has, 2, UUID=U())

wf = {
    'WFWorkflowClientVersion': '4610', 'WFWorkflowMinimumClientVersion': 900, 'WFWorkflowMinimumClientVersionString': '900',
    'WFWorkflowIcon': {'WFWorkflowIconStartColor': 4271458815, 'WFWorkflowIconGlyphNumber': 59511},
    'WFWorkflowImportQuestions': [], 'WFWorkflowTypes': [], 'WFQuickActionSurfaces': [],
    'WFWorkflowInputContentItemClasses': ['WFStringContentItem'], 'WFWorkflowHasShortcutInputVariables': True,
    'WFWorkflowOutputContentItemClasses': [], 'WFWorkflowHasOutputFallback': False, 'WFWorkflowActions': A,
}
with open('AgonWeekly.unsigned.shortcut', 'wb') as f:
    plistlib.dump(wf, f, fmt=plistlib.FMT_BINARY)

depth = []
for a in A:  # every If / Repeat must be opened and closed in order
    p = a['WFWorkflowActionParameters']; m = p.get('WFControlFlowMode')
    if m == 0: depth.append(p['GroupingIdentifier'])
    elif m == 1: assert depth[-1] == p['GroupingIdentifier']
    elif m == 2: assert depth.pop() == p['GroupingIdentifier']
assert not depth
print('ok', len(A), 'actions')
