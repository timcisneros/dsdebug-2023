import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

import {
    createDesignerPresentationCapture,
    summarizeDesignerPresentationCapture,
} from '../src/utils/designerPresentationCapture.js';

const argumentsList = process.argv.slice(2);
const outputFlagIndex = argumentsList.indexOf('--output');
const inputPath = argumentsList[0];
const outputPath =
    outputFlagIndex >= 0
        ? argumentsList[outputFlagIndex + 1]
        : null;
const allowSensitive = argumentsList.includes('--allow-sensitive');

const digest = (value) =>
    createHash('sha256')
        .update(JSON.stringify(value))
        .digest('hex');

if (
    !inputPath ||
    inputPath === '--output' ||
    (outputFlagIndex >= 0 && !outputPath)
) {
    console.error(
        'Usage: npm run capture:clm-catalog -- <getDesignerPresentation.json> [--output <capture.json>]'
    );
    process.exitCode = 1;
} else {
    try {
        const payload = JSON.parse(
            await readFile(inputPath, 'utf8')
        );
        const {
            capture,
            warnings,
            sensitiveIndicators,
        } = createDesignerPresentationCapture(payload);
        const summary =
            summarizeDesignerPresentationCapture(capture);
        const report = {
            file: inputPath,
            sourcePath: capture.sourcePath,
            captureSha256: digest(capture),
            activityCount: summary.activityCount,
            matchedTargetCount: summary.matchedTargetCount,
            targetMatches: summary.targetMatches,
            unmatchedTargets: summary.unmatchedTargets,
            warnings,
            sensitiveIndicators,
            outputFile:
                outputPath &&
                (sensitiveIndicators.length === 0 ||
                    allowSensitive)
                    ? outputPath
                    : null,
            outputBlocked:
                Boolean(outputPath) &&
                sensitiveIndicators.length > 0 &&
                !allowSensitive,
        };

        if (report.outputFile) {
            await writeFile(
                report.outputFile,
                `${JSON.stringify(capture, null, 2)}\n`,
                {
                    encoding: 'utf8',
                    flag: 'wx',
                }
            );
        }

        console.log(JSON.stringify(report, null, 2));
        if (report.outputBlocked) {
            console.error(
                'Capture output was not written because credential-like or personal-data paths were detected. Review the reported paths, remove the data at the source, or explicitly pass --allow-sensitive for a local-only capture.'
            );
            process.exitCode = 1;
        }
    } catch (error) {
        console.error(
            JSON.stringify({
                file: inputPath,
                error:
                    error instanceof Error
                        ? error.message
                        : 'Unable to capture the CLM designer presentation.',
            })
        );
        process.exitCode = 1;
    }
}
