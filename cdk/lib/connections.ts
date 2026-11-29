import {DnsValidatedCertificate} from "@layertwo/cdk-constructs";
import {Construct} from "constructs";

import {RemovalPolicy, Stack, StackProps} from "aws-cdk-lib";
import {
    CachePolicy,
    Distribution,
    S3OriginAccessControl,
    Signing,
    ViewerProtocolPolicy,
} from "aws-cdk-lib/aws-cloudfront";
import {S3BucketOrigin} from "aws-cdk-lib/aws-cloudfront-origins";
import {ARecord, HostedZone, RecordTarget} from "aws-cdk-lib/aws-route53";
import {CloudFrontTarget} from "aws-cdk-lib/aws-route53-targets";
import {Bucket} from "aws-cdk-lib/aws-s3";
import {BucketDeployment, Source} from "aws-cdk-lib/aws-s3-deployment";

export interface ConnectionsStackProps extends StackProps {
    domainName: string;
}

export class ConnectionsStack extends Stack {
    private readonly props: ConnectionsStackProps;
    private readonly bucket: Bucket;
    private readonly hostedZone: HostedZone;
    private readonly distribution: Distribution;

    constructor(scope: Construct, id: string, props: ConnectionsStackProps) {
        super(scope, id, props);
        this.props = props;

        this.bucket = this.buildBucket();
        this.hostedZone = this.createHostedZone();
        this.distribution = this.buildDistribution();
    }

    private buildBucket(): Bucket {
        return new Bucket(this, "ConnectionsBucket", {
            bucketName: "layertwo-connections-maps",
            removalPolicy: RemovalPolicy.RETAIN_ON_UPDATE_OR_DELETE,
            // Generated maps are reproducible; versions would only accrue storage.
            versioned: false,
            minimumTLSVersion: 1.2,
        });
    }

    private createHostedZone(): HostedZone {
        return new HostedZone(this, "HostedZone", {
            zoneName: this.props.domainName,
        });
    }

    private buildDistribution(): Distribution {
        const certificate = new DnsValidatedCertificate(this, "Certificate", {
            domainName: this.props.domainName,
            hostedZone: this.hostedZone,
        });

        const oac = new S3OriginAccessControl(this, "OAC", {
            signing: Signing.SIGV4_ALWAYS,
        });

        // Create CloudFront distribution
        const distribution = new Distribution(this, "Distribution", {
            defaultBehavior: {
                origin: S3BucketOrigin.withOriginAccessControl(this.bucket, {
                    originAccessControl: oac,
                }),
                viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
                cachePolicy: CachePolicy.CACHING_OPTIMIZED,
            },
            defaultRootObject: "index.html",
            domainNames: [this.props.domainName],
            certificate,
        });

        // Deploy files from output directory to S3
        new BucketDeployment(this, "BucketDeployment", {
            sources: [Source.asset("../output")],
            destinationBucket: this.bucket,
            distribution,
            distributionPaths: ["/*"],
            prune: true,
            // default 128 MB OOMs while syncing the ~30 MB output asset
            memoryLimit: 1024,
        });

        // Create A record pointing to CloudFront distribution
        new ARecord(this, "AliasRecord", {
            zone: this.hostedZone,
            recordName: this.props.domainName,
            target: RecordTarget.fromAlias(new CloudFrontTarget(distribution)),
        });

        return distribution;
    }
}
