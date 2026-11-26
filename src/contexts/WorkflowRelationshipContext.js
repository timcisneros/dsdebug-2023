import { createContext, useContext } from 'react';

export const WorkflowRelationshipContext = createContext(null);
export const useWorkflowRelationships = () => useContext(WorkflowRelationshipContext);
