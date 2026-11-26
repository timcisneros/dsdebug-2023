import { useState, useMemo, useImperativeHandle, memo } from 'react';
import {
    Box,
    Tabs,
    IconButton,
} from '@chakra-ui/react';
import { Resizable } from 'react-resizable';
import StepList from './Steps/StepList';
import CollapsibleTree from './Variables/CollapsibleTree';
import Search from './Search';
import TemplateList from './Steps/TemplateList';
import { FiChevronLeft, FiChevronRight } from 'react-icons/fi';
import VariableTracePanel from './Variables/VariableTracePanel';

const SidePanel = ({ definedVariables, variableTrace, placementName, onCancelPlacement, ref }) => {
    // State to control the width of the SidePanel
    const [panelWidth, setPanelWidth] = useState(350);
    const [isPanelOpen, setIsPanelOpen] = useState(true);
    const [tab, setTab] = useState('steps');
    useImperativeHandle(ref, () => ({
        openTrace() {
            setTab('trace');
            setIsPanelOpen(true);
            setPanelWidth((width) => width || 350);
        },
    }), []);

    // Function to handle the resizing of the SidePanel
    const handleResize = (e, { size }) => {
        setPanelWidth(size.width);
    };

    const handleToggleResize = () => {
        setIsPanelOpen((prevPanelOpen) => !prevPanelOpen);
        setPanelWidth(isPanelOpen ? 0 : 350);
    };

    const collapsibleTreeComponent = useMemo(() => {
        return (
            <>
                {definedVariables ? (
                    definedVariables.map((definedVariable) => (
                        <div
                            key={`${definedVariable.type}:${definedVariable.value.name}`}
                        >
                            <CollapsibleTree
                                definedVariable={definedVariable}
                            />
                        </div>
                    ))
                ) : (
                    <div>No Variables</div>
                )}
            </>
        );
    }, [definedVariables]);

    return (
        <>
            <Box position="relative" flexShrink={0}>
                <IconButton
                    aria-label={isPanelOpen ? 'Collapse sidebar' : 'Expand sidebar'}
                    size="lg"
                    width="42px"
                    height="42px"
                    position="absolute"
                    left="100%"
                    border="1px solid #cccccc"
                    borderTop="none"
                    borderLeft="none"
                    borderRadius="0"
                    borderBottomRightRadius={20}
                    zIndex="1"
                    onClick={handleToggleResize}
                >
                    {isPanelOpen ? <FiChevronLeft /> : <FiChevronRight />}
                </IconButton>
                {/* {isPanelOpen && ( */}
                <Resizable
                    width={isPanelOpen ? panelWidth : 0}
                    height={Infinity} // Set to Infinity to allow vertical resizing if needed
                    onResize={handleResize}
                    minConstraints={[120, Infinity]} // Set the minimum width for the SidePanel
                    maxConstraints={[455, Infinity]} // Set the maximum width for the SidePanel
                    resizeHandles={['e']} // Enable the east (right) handle for horizontal resizing
                    axis="x" // Allow horizontal resizing only
                >
                    <Box
                        width={`${panelWidth}px`}
                        borderRight={isPanelOpen ? '1px solid #ccc' : 0}
                    >
                        <Tabs.Root
                            value={tab}
                            onValueChange={({ value }) => setTab(value)}
                            fitted
                            overflow="hidden"
                            lazyMount
                        >
                            <Tabs.List>
                                <Tabs.Trigger value="steps">Steps</Tabs.Trigger>
                                <Tabs.Trigger value="variables">
                                    Variables
                                </Tabs.Trigger>
                                <Tabs.Trigger value="trace">Trace</Tabs.Trigger>
                            </Tabs.List>
                            <Box
                                flex="1"
                                display="flex"
                                flexDirection="column"
                                height="calc(100vh - 90px)"
                            >
                                <Tabs.Content
                                    value="steps"
                                    overflowY="scroll"
                                    height="100vh"
                                    px={4}
                                    py={3}
                                >
                                    {placementName && (
                                        <div className="palette-placement">
                                            <span role="status">Tap the canvas to place {placementName}.</span>
                                            <button type="button" onClick={onCancelPlacement}>Cancel</button>
                                        </div>
                                    )}
                                    <TemplateList />
                                    <StepList />
                                </Tabs.Content>
                                <Tabs.Content value="trace" overflowY="auto" height="100%" px={4} py={3}>
                                    <VariableTracePanel {...variableTrace} />
                                </Tabs.Content>
                                <Tabs.Content
                                    value="variables"
                                    overflowY="scroll"
                                    height="100vh"
                                    px={4}
                                    py={3}
                                >
                                    <Search
                                        definedVariables={definedVariables}
                                    />
                                    <p>Variables: {definedVariables?.length}</p>
                                    {collapsibleTreeComponent}
                                </Tabs.Content>
                            </Box>
                        </Tabs.Root>
                    </Box>
                </Resizable>
                {/* )} */}
            </Box>
        </>
    );
};

export default memo(SidePanel);
