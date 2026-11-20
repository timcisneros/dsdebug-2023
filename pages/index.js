import WorkflowWorkspace from '../src/components/WorkflowWorkspace';
import Head from 'next/head';

export default function Home() {
    return (
        <>
            <Head>
                <title>DSDebug</title>
            </Head>
            <WorkflowWorkspace />
        </>
    );
}
